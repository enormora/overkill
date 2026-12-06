import { z } from 'zod/v4';
import { implementationCatalogSchema } from '../implementation-catalog.ts';
import {
    defaultFailureArtifactPolicy,
    resolvedFailureArtifactPolicySchema
} from '../engine/failure-artifact-policy.ts';
import { propertyWitnessSchema } from '../engine/witness-file.ts';
import { benchmarkNormalizationContextSchema } from '../bench/calibration-evidence.ts';
import { propertyPolicySchema } from '../engine/property-policy.ts';
import { frozenFamilyDefinitionSchema } from './family-transport-schema.ts';
import { runDebugRequestSchema } from './run-debug.ts';
import { snapshotRunSchema } from './snapshot-wire.ts';
import { replayWireSchema } from './replay-wire-schema.ts';

const childSchema = z.strictObject({ kind: z.literal('child'), nodeArguments: z.array(z.string()) });
export const hostProcessSchema = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('direct') }),
    childSchema
]);
const annotationsSchema = z
    .strictObject({ ownership: z.array(z.string()).optional(), tags: z.array(z.string()).optional() });
export const executionCommandFields = {
    implementations: implementationCatalogSchema.nullable().default(null),
    implementationContext: z.strictObject({ projectRoot: z.string() }),
    debug: runDebugRequestSchema.default({ mode: 'off', selectors: [] }),
    snapshots: snapshotRunSchema.nullable().default(null),
    replay: replayWireSchema.nullable().default(null),
    seed: z.string().regex(/^\d+$/v),
    benchmarkProfilePass: z.strictObject({ kind: z.enum([ 'cpu', 'heap' ]), directory: z.string() }).optional(),
    benchmarkNormalization: benchmarkNormalizationContextSchema.nullable().default(null),
    benchmarkGarbageCollection: z.enum([ 'off', 'after-sample' ]).nullable().default(null),
    propertyPolicy: propertyPolicySchema.nullable().default(null),
    failureArtifacts: resolvedFailureArtifactPolicySchema.prefault(defaultFailureArtifactPolicy),
    retryPolicy: z
        .strictObject({
            artifacts: z.enum([ 'first-failure-and-final', 'last-failure-and-final', 'all' ]),
            maxAttempts: z.number().int().positive()
        })
        .nullable(),
    collectionTimeoutMilliseconds: z.number(),
    cwd: z.string(),
    definitionLocationCapture: z.enum([ 'disabled', 'enabled' ]),
    engine: z.discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('default') }),
        z.strictObject({
            exportKind: z.enum([ 'getter', 'value' ]),
            exportName: z.string(),
            kind: z.literal('module'),
            moduleUrl: z.string()
        })
    ]),
    paths: z.array(z.string()),
    hardTimeoutMilliseconds: z.number(),
    maxConcurrency: z.union([ z.number().int().positive(), z.literal('unlimited') ]),
    processBudgets: z.strictObject({
        activeResourceCount: z.number().nullable(),
        javaScriptEngineHeapBytes: z.number().nullable(),
        residentSetBytes: z.number().nullable(),
        residentSetGrowthBytesPerSecond: z.number().nullable()
    }),
    processUsageSamplingIntervalMilliseconds: z.number(),
    root: z.strictObject({
        annotations: annotationsSchema
            .transform(function omitAbsentAnnotations({ ownership, tags }) {
                return { ...ownership === undefined ? {} : { ownership }, ...tags === undefined ? {} : { tags } };
            }),
        controls: z
            .strictObject({
                capture: z.enum([ 'buffered', 'live' ]).optional(),
                duplicateExecution: z.enum([ 'forbidden', 'idempotent' ]).optional(),
                timeoutMilliseconds: z.number().optional()
            })
            .transform(function omitAbsentControls({ capture, duplicateExecution, timeoutMilliseconds }) {
                return {
                    ...capture === undefined ? {} : { capture },
                    ...duplicateExecution === undefined ? {} : { duplicateExecution },
                    ...timeoutMilliseconds === undefined ? {} : { timeoutMilliseconds }
                };
            }),
        title: z.string()
    }),
    scheduling: z.enum([ 'concurrent', 'serial' ]),
    analysis: z.literal(true).optional(),
    family: frozenFamilyDefinitionSchema.nullable().default(null),
    testFamily: z.string(),
    timeoutMilliseconds: z.number()
};

export const supervisedCommandFields = {
    ...executionCommandFields,
    capabilityRestrictions: z.strictObject({ mode: z.enum([ 'disabled', 'enabled' ]) }),
    capture: z.enum([ 'buffered', 'live' ])
};

const diagnosticsSchema = z.array(z.strictObject({ path: z.string(), reason: z.string() }));
const propertyCorpusEntriesSchema = z
    .strictObject({
        checkedIn: z.array(propertyWitnessSchema),
        localCache: z.array(propertyWitnessSchema),
        diagnostics: diagnosticsSchema
    });
export const propertyCorpusSnapshotSchema = z
    .union([
        propertyCorpusEntriesSchema.extend({ replay: propertyWitnessSchema }),
        propertyCorpusEntriesSchema
    ])
    .default({ checkedIn: [], localCache: [], diagnostics: [] });

export const witnessReplayCommandSchema = z.strictObject({
    ...supervisedCommandFields,
    kind: z.literal('run'),
    propertyReplay: propertyWitnessSchema
});
