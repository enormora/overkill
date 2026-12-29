import { utf8ByteLength } from '../utf8-byte-length.ts';
import { createBinaryDiff } from '../diff/binary-diff.ts';
import type { CompleteDiff, Diff, DiffPathSegment, ObjectDiffOperation } from '../diff/diff-shape.ts';
import { serializedValueDiff } from './comparison-result.ts';
import { isLocatedMismatch, type ComparisonMismatch } from './comparison-state.ts';
import { diagnosticTextLimit, previewDiagnosticText } from './diagnostic-text.ts';
import { indexSegment, propertySegment } from './diff-path.ts';
import { serializeValue } from './serialized-value.ts';
import type { SerializedBytes, SerializedValue } from './serialized-value-shape.ts';
import { isAnyArrayBuffer } from './value-brand.ts';

const pathSegmentBytes = 16;
type LocatedMismatch = Extract<ComparisonMismatch, { readonly path: unknown; }>;
type MismatchPath = NonNullable<LocatedMismatch['path']>;

function isBinary(value: unknown): boolean {
    return ArrayBuffer.isView(value) || isAnyArrayBuffer(value);
}

function isBytePreview(value: SerializedValue): value is Extract<SerializedValue, SerializedBytes> {
    return value.kind === 'array-buffer' || value.kind === 'data-view' || value.kind === 'typed-array';
}

function partialBinary(actual: SerializedBytes, expected: SerializedBytes): Diff {
    const limit = Math.min(actual.bytes.length, expected.bytes.length);
    const offset = actual.bytes.findIndex(function isDifferentByte(byte, index) {
        return index < limit && byte !== expected.bytes[index];
    });
    const preview: CompleteDiff | null = offset === -1 ? null : {
        kind: 'array',
        operations: [ {
            operation: 'replace',
            path: [ { kind: 'byte', offset } ],
            to: serializeValue(actual.bytes[offset]),
            from: serializeValue(expected.bytes[offset])
        } ]
    };
    return { kind: 'partial', preview, omission: { stage: 'serialization', reason: 'diff-input', limit } };
}

function binaryPreviewDifference(actual: SerializedValue, expected: SerializedValue): Diff {
    if (!isBytePreview(actual) || !isBytePreview(expected)) {
        return {
            kind: 'partial',
            preview: null,
            omission: { stage: 'serialization', reason: 'diff-input', limit: null }
        };
    }
    return actual.truncation === null && expected.truncation === null
        ? createBinaryDiff(expected.bytes, actual.bytes)
        : partialBinary(actual, expected);
}

function binaryDifference(actual: unknown, expected: unknown): Diff | null {
    return isBinary(actual) && isBinary(expected)
        ? binaryPreviewDifference(serializeValue(actual), serializeValue(expected))
        : null;
}

function segmentLabel(segment: MismatchPath[number]): string {
    if (segment.kind === 'index') {
        return String(segment.index);
    }
    return typeof segment.key === 'symbol' ? segment.key.description ?? '' : String(segment.key);
}

function projectMismatchPath(path: MismatchPath, limit: number): readonly DiffPathSegment[] | null {
    let remaining = limit;
    const projected: DiffPathSegment[] = [];
    for (const segment of path) {
        const preview = previewDiagnosticText(segmentLabel(segment), Math.max(0, remaining - pathSegmentBytes));
        remaining -= utf8ByteLength(preview.text) + pathSegmentBytes;
        if (preview.truncated || remaining < 0) {
            return null;
        }
        projected.push(segment.kind === 'index' ? indexSegment(segment.index) : propertySegment(segment.key));
    }
    return projected;
}

function indexedMismatch(mismatch: LocatedMismatch, path: readonly DiffPathSegment[]): CompleteDiff {
    const index = path.at(-1);
    if (index?.kind !== 'index') {
        return serializedValueDiff(mismatch.actual, mismatch.expected);
    }
    return {
        kind: 'array',
        operations: [ { operation: 'missing-index', index: index.index, value: serializeValue(mismatch.expected) } ]
    };
}

function valueOperation(
    mismatch: LocatedMismatch,
    path: readonly DiffPathSegment[]
): Exclude<ObjectDiffOperation, { readonly operation: 'missing-property'; }> {
    if (mismatch.operation === 'replace') {
        return {
            operation: 'replace',
            path,
            from: serializeValue(mismatch.expected),
            to: serializeValue(mismatch.actual)
        } as const;
    }
    if (mismatch.operation === 'add') {
        return { operation: 'add', path, value: serializeValue(mismatch.actual) } as const;
    }
    return { operation: 'remove', path, value: serializeValue(mismatch.expected) } as const;
}

function locatedMismatch(mismatch: LocatedMismatch, path: readonly DiffPathSegment[]): CompleteDiff {
    if (mismatch.operation === 'missing-property') {
        return {
            kind: 'object',
            operations: [ { operation: 'missing-property', path, value: serializeValue(mismatch.expected) } ]
        };
    }
    if (mismatch.operation === 'missing-index') {
        return indexedMismatch(mismatch, path);
    }
    const operation = valueOperation(mismatch, path);
    return path[0]?.kind === 'index'
        ? { kind: 'array', operations: [ operation ] }
        : { kind: 'object', operations: [ operation ] };
}

function mismatchPreview(mismatch: ComparisonMismatch, path: readonly DiffPathSegment[] | null): CompleteDiff {
    if (mismatch.operation === 'missing-entry') {
        return {
            kind: 'map',
            operations: [ {
                operation: 'missing-entry',
                key: serializeValue(mismatch.key),
                value: serializeValue(mismatch.expected)
            } ]
        };
    }
    if (mismatch.operation === 'missing-member') {
        return {
            kind: 'set',
            operations: [ { operation: 'missing-member', value: serializeValue(mismatch.expected) } ]
        };
    }
    return path === null ? serializedValueDiff(mismatch.actual, mismatch.expected) : locatedMismatch(mismatch, path);
}

function mismatchPath(mismatch: ComparisonMismatch | null): MismatchPath | null {
    return mismatch !== null && isLocatedMismatch(mismatch) ? mismatch.path : null;
}

function collectionDifference(mismatch: ComparisonMismatch | null): Diff {
    const limit = diagnosticTextLimit();
    const rawPath = mismatchPath(mismatch);
    const path = rawPath === null ? null : projectMismatchPath(rawPath, limit);
    const pathOmitted = rawPath !== null && path === null;
    return {
        kind: 'partial',
        preview: mismatch === null ? null : mismatchPreview(mismatch, path),
        omission: {
            stage: 'serialization',
            reason: pathOmitted ? 'path-bytes' : 'collection-diff',
            limit: pathOmitted ? limit : null
        }
    };
}

function isObject(value: unknown): boolean {
    return typeof value === 'object' && value !== null;
}

function hasNonObjectOperand(actual: unknown, expected: unknown): boolean {
    return !isObject(actual) || !isObject(expected);
}

export function projectComparisonDiff(actual: unknown, expected: unknown, mismatch: ComparisonMismatch | null): Diff {
    const binary = binaryDifference(actual, expected);
    if (binary !== null) {
        return binary;
    }
    if (mismatch === null && hasNonObjectOperand(actual, expected)) {
        return serializedValueDiff(actual, expected);
    }
    return collectionDifference(mismatch);
}
