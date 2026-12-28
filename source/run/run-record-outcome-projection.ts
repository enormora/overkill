import { boundDiagnosticText } from '../compare/diagnostic-text.ts';
import type { SerializedValue } from '../compare/serialized-value-shape.ts';
import type { RunnerError } from '../engine/run-result.ts';
import type { TestAttemptResult, TestFailure, TestOutcome } from '../test-backbone/test-result.ts';
import type { RunRecordTestAttempt, RunRecordTestFailure, RunRecordTestOutcome } from './run-record-outcomes.ts';
import type { RunRecordResult } from './run-record-types.ts';
import { serializeFailedCheck } from './resource-check-serialization.ts';

const maximumRetainedRunnerDiagnostics = 100;

export type ConvertDiagnostic = (value: unknown, knownFields: readonly string[]) => SerializedValue;

function recordedAssertionFailure(
    failure: Extract<TestFailure, { readonly kind: 'assertion'; }>,
    convert: ConvertDiagnostic
): RunRecordTestFailure {
    const [ first, ...remaining ] = failure.checks;
    return {
        ...failure,
        checks: [
            serializeFailedCheck(first, function convertFirst(value) {
                return convert(value, []);
            }),
            ...remaining.map(function recordCheck(check) {
                return serializeFailedCheck(check, function convertRemaining(value) {
                    return convert(value, []);
                });
            })
        ]
    };
}

function recordedResourceFailure(
    failure: Extract<TestFailure, { readonly kind: 'resource-check'; }>,
    convert: ConvertDiagnostic
): RunRecordTestFailure {
    const [ first, ...remaining ] = failure.failures;
    const project = function projectEvidence(value: unknown): SerializedValue {
        return convert(value, []);
    };
    return {
        ...failure,
        failures: [
            { ...first, check: serializeFailedCheck(first.check, project) },
            ...remaining.map(function recordFinding(finding) {
                return { ...finding, check: serializeFailedCheck(finding.check, project) };
            })
        ]
    };
}

function recordedThrownFailure(
    failure: Extract<TestFailure, { readonly kind: 'body-error' | 'cleanup-error'; }>,
    convert: ConvertDiagnostic
): RunRecordTestFailure {
    const { message, name, stack, thrown, thrownEncoding } = failure.error;
    return {
        ...failure,
        error: { message, name, stack, thrown: thrownEncoding === 'serialized' ? thrown : convert(thrown, []) }
    };
}

function recordedOtherFailure(
    failure: Exclude<TestFailure, { readonly kind: 'assertion' | 'resource-check'; }>,
    convert: ConvertDiagnostic
): RunRecordTestFailure {
    if (failure.kind === 'body-error' || failure.kind === 'cleanup-error') {
        return recordedThrownFailure(failure, convert);
    }
    if (failure.kind !== 'test-contract') {
        return failure;
    }
    const knownFields = failure.code === 'invalid-assertion-protocol' ? [ 'path', 'reason' ] : [];
    return { ...failure, actual: convert(failure.actual, knownFields) };
}

function recordedFailure(failure: TestFailure, convert: ConvertDiagnostic): RunRecordTestFailure {
    if (failure.kind === 'resource-check') {
        return recordedResourceFailure(failure, convert);
    }
    if (failure.kind === 'assertion') {
        return recordedAssertionFailure(failure, convert);
    }
    return recordedOtherFailure(failure, convert);
}

export function recordedOutcome(
    outcome: TestOutcome | null,
    convert: ConvertDiagnostic
): RunRecordTestOutcome | null {
    if (outcome?.kind !== 'fail') {
        return outcome;
    }

    const [ first, ...remaining ] = outcome.failures;

    return {
        ...outcome,
        failures: [
            recordedFailure(first, convert),
            ...remaining.map(function recordFailure(failure) {
                return recordedFailure(failure, convert);
            })
        ]
    };
}

export function recordedAttempts(
    attempts: readonly [TestAttemptResult, ...readonly TestAttemptResult[]],
    convert: ConvertDiagnostic
): readonly [RunRecordTestAttempt, ...readonly RunRecordTestAttempt[]] {
    function recordAttempt(attempt: TestAttemptResult): RunRecordTestAttempt {
        return { ...attempt, outcome: recordedOutcome(attempt.outcome, convert) };
    }
    const [ first, ...remaining ] = attempts;
    return [ recordAttempt(first), ...remaining.map(recordAttempt) ];
}

export function recordedRunnerError(
    error: RunnerError,
    convert: ConvertDiagnostic,
    boundText: boolean
): RunRecordResult['runnerErrors'][number] {
    const cause = convert(error.cause, []);
    if (!boundText) {
        return { ...error, cause };
    }
    return {
        ...error,
        cause,
        message: boundDiagnosticText(error.message),
        diagnostics: error
            .diagnostics
            .slice(0, maximumRetainedRunnerDiagnostics)
            .map(function (detail) {
                return {
                    label: boundDiagnosticText(detail.label),
                    value: boundDiagnosticText(detail.value)
                };
            })
            .concat(
                error.diagnostics.length > maximumRetainedRunnerDiagnostics
                    ? [ {
                        label: 'Serialization omission',
                        value: `serialization omitted: runner diagnostics (${maximumRetainedRunnerDiagnostics})`
                    } ]
                    : []
            )
    };
}
