import { types } from 'node:util';
import { createBinaryDiff } from '../diff/binary-diff.ts';
import { createStringHunks } from '../diff/string-diff.ts';
import type { CompleteDiff, Diff, DiffPathSegment } from '../diff/diff-shape.ts';
import {
    comparisonResult,
    emptyPath,
    failedResult,
    passedResult,
    serializedValueDiff as createSerializedValueDiff,
    valueMismatch,
    type ComparisonResult as StructuredComparisonResult
} from './comparison-result.ts';
import type { ComparisonMismatch } from './comparison-state.ts';
import { comparePartially, compareWithMismatch } from './raw-comparison.ts';
import { indexSegment, propertySegment } from './diff-path.ts';
import { diagnosticTextLimit, previewDiagnosticText } from './diagnostic-text.ts';
import { currentSerializationBudget } from './serialization-context.ts';
import { serializeValue } from './serialized-value.ts';

export type ComparisonResult = StructuredComparisonResult;

export const serializedValueDiff: (actual: unknown, expected: unknown) => CompleteDiff = createSerializedValueDiff;

export function compareEqualValues(actual: unknown, expected: unknown): ComparisonResult {
    return Object.is(actual, expected) ? passedResult(actual, expected) : failedResult(actual, expected, null);
}

export function compareStringEquality(actual: string, expected: string): ComparisonResult {
    if (Object.is(actual, expected)) {
        return passedResult(actual, expected);
    }
    const limit = Math.min(diagnosticTextLimit(), 8192);
    if (previewDiagnosticText(actual, limit).truncated || previewDiagnosticText(expected, limit).truncated) {
        return failedResult(actual, expected, {
            kind: 'partial', preview: serializedValueDiff(actual, expected),
            omission: { stage: 'serialization', reason: 'diff-input', limit }
        });
    }
    return failedResult(actual, expected, {
        actual,
        expected,
        hunks: createStringHunks(expected, actual),
        kind: 'string'
    });
}

function binaryDifference(actual: unknown, expected: unknown): Diff | null {
    if (!isBinary(actual) || !isBinary(expected)) {
        return null;
    }
    const actualEvidence = serializeValue(actual);
    const expectedEvidence = serializeValue(expected);
    if (!('bytes' in actualEvidence) || !('bytes' in expectedEvidence)) {
        return { kind: 'partial', preview: null, omission: { stage: 'serialization', reason: 'diff-input', limit: null } };
    }
    if (actualEvidence.truncation === null && expectedEvidence.truncation === null) {
        return createBinaryDiff(expectedEvidence.bytes, actualEvidence.bytes);
    }
    const limit = Math.min(actualEvidence.bytes.length, expectedEvidence.bytes.length);
    const offset = actualEvidence.bytes.findIndex((byte, index) => index < limit && byte !== expectedEvidence.bytes[index]);
    const preview: CompleteDiff | null = offset < 0 ? null : {
        kind: 'array',
        operations: [ {
            operation: 'replace',
            path: [ { kind: 'byte', offset } ],
            to: serializeValue(actualEvidence.bytes[offset]),
            from: serializeValue(expectedEvidence.bytes[offset])
        } ]
    };
    return { kind: 'partial', preview, omission: { stage: 'serialization', reason: 'diff-input', limit } };
}

function isObject(value: unknown): value is object {
    return typeof value === 'object' && value !== null;
}

function isBinary(value: unknown): boolean {
    return ArrayBuffer.isView(value) || types.isAnyArrayBuffer(value);
}

function compareStructured(actual: unknown, expected: unknown, mode: 'exact' | 'partial'): ComparisonResult {
    const result = compareWithMismatch(actual, expected, mode);
    if (result.passed) {
        return passedResult(actual, expected);
    }
    const binary = binaryDifference(actual, expected);
    if (binary !== null) {
        return failedResult(actual, expected, binary);
    }
    const { mismatch } = result;
    if (mismatch === null && (!isObject(actual) || !isObject(expected))) {
        return valueMismatch(actual, expected);
    }
    const limit = diagnosticTextLimit();
    const rawPath = mismatch !== null && 'path' in mismatch ? mismatch.path : null;
    const path = rawPath === null ? null : projectMismatchPath(rawPath, limit);
    const preview = mismatch === null ? null : mismatchPreview(mismatch, path);
    return failedResult(actual, expected, {
        kind: 'partial', preview, omission: {
            stage: 'serialization',
            reason: rawPath !== null && path === null ? 'path-bytes' : 'collection-diff',
            limit: rawPath !== null && path === null ? limit : null
        }
    });
}

function projectMismatchPath(
    path: NonNullable<Extract<ComparisonMismatch, { readonly path: unknown; }>['path']>,
    limit: number
): readonly DiffPathSegment[] | null {
    let remaining = limit;
    const projected: DiffPathSegment[] = [];
    for (const segment of path) {
        const label = segment.kind === 'index' ? String(segment.index)
            : typeof segment.key === 'symbol' ? segment.key.description ?? '' : String(segment.key);
        const preview = previewDiagnosticText(label, Math.max(0, remaining - 16));
        remaining -= Buffer.byteLength(preview.text) + 16;
        if (preview.truncated || remaining < 0) {
            return null;
        }
        projected.push(segment.kind === 'index' ? indexSegment(segment.index) : propertySegment(segment.key));
    }
    return projected;
}

function mismatchPreview(mismatch: ComparisonMismatch, path: readonly DiffPathSegment[] | null): CompleteDiff {
    if (mismatch.operation === 'missing-entry') {
        return { kind: 'map', operations: [ {
            operation: 'missing-entry', key: serializeValue(mismatch.key), value: serializeValue(mismatch.expected)
        } ] };
    }
    if (mismatch.operation === 'missing-member') {
        return { kind: 'set', operations: [ { operation: 'missing-member', value: serializeValue(mismatch.expected) } ] };
    }
    if (path === null) {
        return serializedValueDiff(mismatch.actual, mismatch.expected);
    }
    if (mismatch.operation === 'missing-property') {
        return { kind: 'object', operations: [ { operation: 'missing-property', path, value: serializeValue(mismatch.expected) } ] };
    }
    if (mismatch.operation === 'missing-index') {
        const index = path.at(-1);
        return index?.kind === 'index'
            ? { kind: 'array', operations: [ { operation: 'missing-index', index: index.index, value: serializeValue(mismatch.expected) } ] }
            : serializedValueDiff(mismatch.actual, mismatch.expected);
    }
    const operation = mismatch.operation === 'replace' ? {
        operation: mismatch.operation, path, from: serializeValue(mismatch.expected), to: serializeValue(mismatch.actual)
    } : {
        operation: mismatch.operation, path, value: serializeValue(mismatch.operation === 'add' ? mismatch.actual : mismatch.expected)
    };
    return path[0]?.kind === 'index' ? { kind: 'array', operations: [ operation ] } : { kind: 'object', operations: [ operation ] };
}

export function compareDeepValues(actual: unknown, expected: unknown): ComparisonResult {
    return compareStructured(actual, expected, 'exact');
}

export function comparePartialValue(actual: unknown, expected: unknown): ComparisonResult {
    return compareStructured(actual, expected, 'partial');
}

export function compareArrayContainsPartial(actual: unknown, expected: unknown): ComparisonResult {
    if (!Array.isArray(actual)) {
        return valueMismatch(actual, expected);
    }

    const passed = actual.some(function itemMatches(item) {
        return comparePartially(item, expected);
    });

    return passed
        ? passedResult(actual, expected)
        : failedResult(actual, expected, {
            kind: 'array',
            operations: [
                {
                    operation: 'missing-member',
                    value: serializeValue(expected)
                }
            ]
        });
}

export function compareMembersPartialDeepEqual(actual: unknown, expected: unknown): ComparisonResult {
    if (!Array.isArray(actual) || !Array.isArray(expected)) {
        return valueMismatch(actual, expected);
    }

    const budget = currentSerializationBudget();
    const limit = Math.min(budget.arrayEntries, 4096, Math.floor(budget.operandBytes / 96));
    const missing: unknown[] = [];
    let missingCount = 0;
    expected.forEach(function compareMember(expectedMember) {
        if (actual.every(item => !comparePartially(item, expectedMember))) {
            missingCount += 1;
            if (missing.length < limit) {
                missing.push(expectedMember);
            }
        }
    });
    if (missingCount === 0) {
        return passedResult(actual, expected);
    }
    const diff: CompleteDiff = {
        kind: 'array',
        operations: missing.map(member => ({ operation: 'missing-member', value: serializeValue(member) }))
    };
    return failedResult(actual, expected, missingCount === missing.length ? diff : {
        kind: 'partial', preview: diff,
        omission: { stage: 'serialization', reason: 'collection-diff', limit }
    });
}

export function serializedOutcome(actual: unknown, expected: unknown, passed: boolean): ComparisonResult {
    return comparisonResult({ actual, diff: null, expected, passed, path: emptyPath });
}
