import { z } from 'zod/v4';
import { runtimeStateDirectorySchema, historyPolicySchema, defaultHistoryPolicy } from '../config/history-policy.ts';
import { loaderSchema } from '../config/schema.ts';
import {
    normalizedMicrotestProfileSchema,
    normalizedProcessBudgetsSchema
} from '../config/normalized-microtest-schema.ts';
import { diagnosticVolumeSchema } from '../engine/diagnostic-volume.ts';
import { runDebugRequestSchema } from './run-debug.ts';
import { portableRunEngineSchema } from './run-execution-descriptors-schema.ts';
import { runSelectionSchema } from './run-selection-schema.ts';
import { fileModuleBoundarySchema } from './file-module-boundary.ts';

const fileSchema = z.strictObject({
    file: z.string().min(1),
    fileSet: z.string().nullable(),
    href: z.url(),
    path: z.string().min(1)
});

const configFileSchema = z.strictObject({
    kind: z.literal('config-file'),
    request: z.strictObject({ cwd: z.string().min(1), configPath: z.string().min(1).nullable() }),
    resolvedPath: z.string().min(1).nullable()
});
const sourceSchema = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('memory') }),
    configFileSchema
]);
const executionSchema = z.discriminatedUnion('mode', [
    z.strictObject({ mode: z.literal('profile-default') }),
    z.strictObject({ mode: z.literal('serial') })
]);
const requestSchema = z.strictObject({
    baselineUpdateMode: z.literal('none'),
    capabilityRestrictions: z.strictObject({ mode: z.enum([ 'disabled', 'enabled' ]) }),
    capture: z.literal('buffered'),
    coverage: z.boolean(),
    debug: runDebugRequestSchema.default({ mode: 'off', selectors: [] }),
    diagnosticVolume: diagnosticVolumeSchema.default('bounded'),
    execution: executionSchema,
    measureProcessUsage: z.boolean().nullable(),
    order: z.enum([ 'lexical', 'plan', 'seeded' ]),
    paths: z.array(z.string()),
    profile: z.string().min(1),
    processBudgetOverrides: normalizedProcessBudgetsSchema.nullable(),
    processUsageSamplingIntervalMilliseconds: z.number().int().positive().nullable(),
    selection: runSelectionSchema,
    shard: z.strictObject({ index: z.number().int().positive(), total: z.number().int().positive() }),
    record: z.boolean(),
    recordForMerge: z.boolean().default(false),
    lastFailed: z.boolean(),
    timingCollection: z.enum([ 'precise', 'profile-default' ]),
    verbose: z.literal(false),
    workers: z.null()
});
export const frozenMicrotestPolicySchema = z.strictObject({
    moduleBoundary: fileModuleBoundarySchema.nullable().default(null),
    source: sourceSchema,
    cwd: z.string().min(1),
    projectRoot: z.string().min(1),
    files: z.tuple([ fileSchema ]).rest(fileSchema),
    loader: loaderSchema,
    profile: normalizedMicrotestProfileSchema,
    request: requestSchema,
    engine: portableRunEngineSchema,
    history: historyPolicySchema.default(defaultHistoryPolicy),
    runtimeStateDir: runtimeStateDirectorySchema.nullable(),
    storageProjectRoot: z.string().optional()
});
