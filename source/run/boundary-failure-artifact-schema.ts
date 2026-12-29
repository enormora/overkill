import { z } from 'zod/v4';
import { boundaryUsageSampleLimit, type BoundaryFailureArtifact } from '../engine/run-artifact.ts';
import { attemptIdSchema, workIdSchema } from '../test-backbone/identity-schema.ts';
import { runArtifactIdSchema } from '../engine/artifact-schema.ts';
import { processUsageSnapshotSchema } from './run-runtime-schema.ts';

const evidence = {
    timestamp: z.iso.datetime(),
    workerId: z.string().nullable(),
    nodeVersion: z.string().nullable(),
    activeWork: z.array(z.strictObject({ work: workIdSchema, attempt: attemptIdSchema })),
    capture: z.literal('automatic'),
    completeness: z.literal('best-effort')
};
const source = z.enum([ 'native', 'boundary-captured' ]);
const workerCrashPayloadSchema = z.strictObject({
    ...evidence,
    kind: z.literal('worker-crash'),
    reason: z.string(),
    exitCode: z.number().int().nullable(),
    signal: z.string().nullable(),
    coreDumpPath: z.string().nullable(),
    nativeAddons: z.array(z.string()).nullable()
});
const idSchema = runArtifactIdSchema.and(z.object({ subtype: z.literal('worker-crash') }));
const boundaryFailureArtifactVariantSchema = z.strictObject({
    id: idSchema,
    source,
    payload: workerCrashPayloadSchema
});
const id2Schema = runArtifactIdSchema.and(z.object({ subtype: z.literal('process-exhaustion') }));
const boundaryFailureArtifactVariant2Schema = z.strictObject({
    id: id2Schema,
    source,
    payload: z.strictObject({
        ...evidence,
        kind: z.literal('process-exhaustion'),
        metric: z.enum([
            'activeResourceCount',
            'javaScriptEngineHeapBytes',
            'residentSetBytes',
            'residentSetGrowthBytesPerSecond'
        ]),
        budget: z.number(),
        observed: z.number(),
        enforcement: z.enum([ 'post-test-diagnostic', 'sampled', 'v8-heap-limit' ]),
        processUsageSamplingIntervalMilliseconds: z.number().positive().nullable(),
        samples: z.array(processUsageSnapshotSchema).max(boundaryUsageSampleLimit)
    })
});
export const boundaryFailureArtifactSchema: z.ZodType<BoundaryFailureArtifact> = z.union([
    boundaryFailureArtifactVariantSchema,
    boundaryFailureArtifactVariant2Schema
]);
