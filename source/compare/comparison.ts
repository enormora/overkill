import { createStringHunks } from '../diff/string-diff.ts';
import type { CompleteDiff } from '../diff/diff-shape.ts';
import {
    comparisonResult,
    emptyPath,
    failedResult,
    passedResult,
    serializedValueDiff as createSerializedValueDiff,
    valueMismatch,
    type ComparisonResult as StructuredComparisonResult
} from './comparison-result.ts';
import { comparePartially, compareWithMismatch } from './raw-comparison.ts';
import { diagnosticTextLimit, previewDiagnosticText } from './diagnostic-text.ts';
import { diagnosticNodeBytes, maximumDiagnosticEntries } from './diagnostic-projection.ts';
import { projectComparisonDiff } from './diagnostic-diff.ts';
import { currentSerializationBudget } from './serialization-context.ts';
import { serializeValue } from './serialized-value.ts';

const maximumStringDiffBytes = 8192;

export type ComparisonResult = StructuredComparisonResult;

export const serializedValueDiff: (actual: unknown, expected: unknown) => CompleteDiff = createSerializedValueDiff;

export function compareEqualValues(actual: unknown, expected: unknown): ComparisonResult {
    return Object.is(actual, expected) ? passedResult(actual, expected) : failedResult(actual, expected, null);
}

export function compareStringEquality(actual: string, expected: string): ComparisonResult {
    if (Object.is(actual, expected)) {
        return passedResult(actual, expected);
    }
    const limit = Math.min(diagnosticTextLimit(), maximumStringDiffBytes);
    if (previewDiagnosticText(actual, limit).truncated || previewDiagnosticText(expected, limit).truncated) {
        return failedResult(actual, expected, {
            kind: 'partial',
            preview: serializedValueDiff(actual, expected),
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

function compareStructured(actual: unknown, expected: unknown, mode: 'exact' | 'partial'): ComparisonResult {
    const result = compareWithMismatch(actual, expected, mode);
    if (result.passed) {
        return passedResult(actual, expected);
    }
    return failedResult(actual, expected, projectComparisonDiff(actual, expected, result.mismatch));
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

type MissingMembers = { readonly missing: readonly unknown[]; readonly missingCount: number; readonly limit: number; };

function findMissingMembers(actual: readonly unknown[], expected: readonly unknown[]): MissingMembers {
    const budget = currentSerializationBudget();
    const limit = Math.min(
        budget.arrayEntries,
        maximumDiagnosticEntries,
        Math.floor(budget.operandBytes / diagnosticNodeBytes)
    );
    const missing: unknown[] = [];
    let missingCount = 0;
    expected.forEach(function compareMember(expectedMember) {
        if (
            actual.every(function (item) {
                return !comparePartially(item, expectedMember);
            })
        ) {
            missingCount += 1;
            if (missing.length < limit) {
                missing.push(expectedMember);
            }
        }
    });
    return { missing, missingCount, limit };
}

export function compareMembersPartialDeepEqual(actual: unknown, expected: unknown): ComparisonResult {
    if (!Array.isArray(actual) || !Array.isArray(expected)) {
        return valueMismatch(actual, expected);
    }

    const { missing, missingCount, limit } = findMissingMembers(actual, expected);
    if (missingCount === 0) {
        return passedResult(actual, expected);
    }
    const diff: CompleteDiff = {
        kind: 'array',
        operations: missing.map(function (member) {
            return { operation: 'missing-member', value: serializeValue(member) };
        })
    };
    return failedResult(
        actual,
        expected,
        missingCount === missing.length ? diff : {
            kind: 'partial',
            preview: diff,
            omission: { stage: 'serialization', reason: 'collection-diff', limit }
        }
    );
}

export function serializedOutcome(actual: unknown, expected: unknown, passed: boolean): ComparisonResult {
    return comparisonResult({ actual, diff: null, expected, passed, path: emptyPath });
}
