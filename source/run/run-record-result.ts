import { z } from 'zod/v4';
import { projectDiagnosticLocation, resolveSourceLocations } from '../assertion-protocol/source-location.ts';
import { serializeDiagnosticFields, serializeValue } from '../compare/serialized-value.ts';
import type { SerializedValue } from '../compare/serialized-value-shape.ts';
import type {
    HedgedConflictArtifact,
    RunArtifact,
    RunResult
} from '../engine/run-result.ts';
import { serializedValueSchema } from '../compare/serialized-value-schema.ts';
import {
    recordedAttempts,
    recordedOutcome,
    recordedRunnerError,
    type ConvertDiagnostic
} from './run-record-outcome-projection.ts';
import { runDiagnosticsSchema } from './run-result-schema.ts';
import type { RunRecordResult } from './run-record-types.ts';
import { convertResourceCheckSnapshot } from './resource-check-serialization.ts';

function projectDiagnostic(value: unknown, knownFields: readonly string[]): SerializedValue {
    return knownFields.length === 0 ? serializeValue(value) : serializeDiagnosticFields(value, knownFields);
}

function isHedgedConflict(artifact: RunArtifact): artifact is HedgedConflictArtifact {
    return artifact.payload.kind === 'hedged-conflict';
}

function recordedArtifact(artifact: RunArtifact, convert: ConvertDiagnostic): RunRecordResult['artifacts'][number] {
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
    return bound
        ? [ projectDiagnosticLocation(first), ...remaining.map(projectDiagnosticLocation) ]
        : [ first, ...remaining ];
}

function convertedDiagnostics(
    result: RunDiagnostics,
    convert: ConvertDiagnostic,
    boundText: boolean
): SerializedRunDiagnostics {
    return {
        resourceChecks: result.resourceChecks.map(function recordSnapshot(snapshot) {
            return convertResourceCheckSnapshot(snapshot, function (value) {
                return convert(value, []);
            });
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
        runnerErrors: result.runnerErrors.map(function recordError(error) {
            return recordedRunnerError(error, convert, boundText);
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
