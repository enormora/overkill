import { boundDiagnosticText } from '../compare/diagnostic-text.ts';
import { z } from 'zod/v4';
import { projectDiagnosticLocation, resolveSourceLocations } from '../assertion-protocol/source-location.ts';
import { serializeDiagnosticFields, serializeValue, type SerializedValue } from '../compare/serialized-value.ts';
import type {
    HedgedConflictArtifact,
    RunArtifact,
    RunResult,
    TestAttemptResult,
    TestFailure,
    TestOutcome
} from '../engine/run-result.ts';
import { serializedValueSchema } from '../compare/serialized-value-schema.ts';
import { runDiagnosticsSchema } from './run-result-schema.ts';
import type {
    RunRecordArtifact,
    RunRecordTestAttempt,
    RunRecordTestFailure,
    RunRecordTestOutcome
} from './run-record-outcomes.ts';
import type { RunRecordResult } from './run-record-types.ts';
import { convertResourceCheckSnapshot, serializeFailedCheck } from './resource-check-serialization.ts';

type ConvertDiagnostic = (value: unknown, knownFields: readonly string[]) => SerializedValue;

function projectDiagnostic(value: unknown, knownFields: readonly string[]): SerializedValue {
    return knownFields.length === 0 ? serializeValue(value) : serializeDiagnosticFields(value, knownFields);
}

function recordedFailure(failure: TestFailure, convert: ConvertDiagnostic): RunRecordTestFailure {
    if (failure.kind === 'body-error' || failure.kind === 'cleanup-error') {
        const { message, name, stack, thrown, thrownEncoding } = failure.error;
        return { ...failure, error: {
            message, name, stack, thrown: thrownEncoding === 'serialized' ? thrown : convert(thrown, [])
        } };
    }

    if (failure.kind === 'resource-check') {
        const [ first, ...remaining ] = failure.failures;
        return {
            ...failure,
            failures: [
                { ...first, check: serializeFailedCheck(first.check, value => convert(value, [])) },
                ...remaining.map(function recordFinding(finding) {
                    return { ...finding, check: serializeFailedCheck(finding.check, value => convert(value, [])) };
                })
            ]
        };
    }
    if (failure.kind === 'assertion') {
        const [ first, ...remaining ] = failure.checks;
        return {
            ...failure,
            checks: [
                serializeFailedCheck(first, value => convert(value, [])),
                ...remaining.map(function recordCheck(check) {
                    return serializeFailedCheck(check, value => convert(value, []));
                })
            ]
        };
    }
    if (failure.kind !== 'test-contract') {
        return failure;
    }
    const knownFields = failure.code === 'invalid-assertion-protocol' ? [ 'path', 'reason' ] : [];
    return { ...failure, actual: convert(failure.actual, knownFields) };
}

function recordedOutcome(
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

function isHedgedConflict(artifact: RunArtifact): artifact is HedgedConflictArtifact {
    return artifact.payload.kind === 'hedged-conflict';
}

function recordedAttempts(
    attempts: readonly [TestAttemptResult, ...readonly TestAttemptResult[]],
    convert: ConvertDiagnostic
): readonly [RunRecordTestAttempt, ...readonly RunRecordTestAttempt[]] {
    function recordAttempt(attempt: TestAttemptResult): RunRecordTestAttempt {
        return { ...attempt, outcome: recordedOutcome(attempt.outcome, convert) };
    }
    const [ first, ...remaining ] = attempts;
    return [ recordAttempt(first), ...remaining.map(recordAttempt) ];
}

function recordedArtifact(artifact: RunArtifact, convert: ConvertDiagnostic): RunRecordArtifact {
    if (!isHedgedConflict(artifact)) {
        return artifact;
    }

    return {
        ...artifact,
        payload: {
            ...artifact.payload,
            authoritative: {
                ...artifact.payload.authoritative,
                attempts: recordedAttempts(artifact.payload.authoritative.attempts, convert),
                outcome: recordedOutcome(artifact.payload.authoritative.outcome, convert)
            },
            conflicting: {
                ...artifact.payload.conflicting,
                attempts: recordedAttempts(artifact.payload.conflicting.attempts, convert),
                outcome: recordedOutcome(artifact.payload.conflicting.outcome, convert)
            }
        }
    };
}

export type SerializedRunDiagnostics = Pick<
    RunRecordResult,
    'artifacts' | 'perTest' | 'resourceChecks' | 'runnerErrors'
>;
type RunDiagnostics = Pick<RunResult, 'artifacts' | 'perTest' | 'resourceChecks' | 'runnerErrors'>;

function diagnosticDefinitionLocations(
    locations: RunResult['perTest'][number]['definitionLocations'],
    bound: boolean
): SerializedRunDiagnostics['perTest'][number]['definitionLocations'] {
    const [ first, ...remaining ] = resolveSourceLocations(locations);
    return bound ? [ projectDiagnosticLocation(first), ...remaining.map(projectDiagnosticLocation) ] : [ first, ...remaining ];
}

function convertedDiagnostics(
    result: RunDiagnostics,
    convert: ConvertDiagnostic,
    boundText: boolean
): SerializedRunDiagnostics {
    return {
        resourceChecks: result.resourceChecks.map(function recordSnapshot(snapshot) {
            return convertResourceCheckSnapshot(snapshot, value => convert(value, []));
        }),
        artifacts: result.artifacts.map(function recordArtifact(artifact) {
            return recordedArtifact(artifact, convert);
        }),
        perTest: result.perTest.map(function recordTestOutcome(test) {
            return {
                ...test,
                definitionLocations: diagnosticDefinitionLocations(test.definitionLocations, boundText),
                attempts: recordedAttempts(test.attempts, convert),
                outcome: recordedOutcome(test.outcome, convert)
            };
        }),
        runnerErrors: result.runnerErrors.map(function recordErrorCause(error) {
            const cause = convert(error.cause, []);
            if (!boundText) {
                return { ...error, cause };
            }
            return {
                ...error,
                cause,
                message: boundDiagnosticText(error.message),
                diagnostics: error.diagnostics.slice(0, 100).map(detail => ({
                    label: boundDiagnosticText(detail.label),
                    value: boundDiagnosticText(detail.value)
                })).concat(error.diagnostics.length > 100 ? [ {
                    label: 'Serialization omission',
                    value: 'serialization omitted: runner diagnostic entries (100)'
                } ] : [])
            };
        })
    };
}

const serializedDiagnosticsSchema: z.ZodType<SerializedRunDiagnostics> = z.intersection(
    runDiagnosticsSchema.transform(function parseDiagnosticValues(diagnostics) {
        return convertedDiagnostics(diagnostics, function parseValue(value) {
            return serializedValueSchema.parse(value);
        }, false);
    }),
    z.record(z.string(), z.json())
);

export function serializeRunDiagnostics(result: RunDiagnostics): SerializedRunDiagnostics {
    return serializedDiagnosticsSchema.parse(convertedDiagnostics(result, projectDiagnostic, true));
}

export function parseSerializedRunDiagnostics(value: unknown): SerializedRunDiagnostics {
    return serializedDiagnosticsSchema.parse(value);
}

export function recordedRunResult(result: RunResult): RunRecordResult {
    return { ...result, ...convertedDiagnostics(result, projectDiagnostic, true) };
}
