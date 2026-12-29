import { z } from 'zod/v4';
import { resourceScopes, runTimingSpanKinds } from '../engine/run-timings.ts';

export const processUsageSnapshotSchema = z.strictObject({
    activeResourceCount: z.number(),
    activeResourceTypes: z.array(z.string()),
    capturedAtMicroseconds: z.number(),
    javaScriptEngineHeapBytes: z.number(),
    residentSetBytes: z.number()
});
export const processUsageSchema = z.strictObject({
    activeResourceTypes: z.array(z.string()),
    end: processUsageSnapshotSchema,
    peakActiveResourceCount: z.number(),
    peakJavaScriptEngineHeapBytes: z.number(),
    peakResidentSetBytes: z.number(),
    peakResidentSetGrowthBytesPerSecond: z.number(),
    sampleCount: z.number(),
    start: processUsageSnapshotSchema
});
export const runTimingSpanSchema = z.strictObject({
    durationMicroseconds: z.number(),
    kind: z.enum(runTimingSpanKinds),
    label: z.string().nullable(),
    processId: z.string().nullable(),
    resource: z.strictObject({ name: z.string(), scope: z.enum(resourceScopes) }).nullable(),
    startOffsetMicroseconds: z.number().nullable(),
    startTimeUnixMicroseconds: z.number(),
    status: z.enum([ 'cancelled', 'failure', 'success', 'timeout' ]),
    workerId: z.string().nullable()
});
const aggregatesSchema = z.array(
    z.strictObject({
        count: z.number(),
        durationMicroseconds: z.number(),
        kind: z.enum(runTimingSpanKinds)
    })
);
const preciseSchema = z
    .strictObject({
        aggregates: aggregatesSchema,
        ambientNoise: z.enum([ 'high', 'low', 'medium', 'unknown' ]),
        droppedSpanCount: z.number(),
        overhead: z.strictObject({
            aggregationMicroseconds: z.number(),
            recordingMicroseconds: z.number(),
            renderingMicroseconds: z.number(),
            serializationMicroseconds: z.number()
        }),
        observationWindow: z.strictObject({
            durationMicroseconds: z.number(),
            startTimeUnixMicroseconds: z.number()
        }),
        slowestSpans: z.array(runTimingSpanSchema),
        slowestSpanLimit: z.number(),
        spanLimit: z.number(),
        spans: z.array(runTimingSpanSchema),
        truncated: z.boolean()
    });
export const runTimingsSchema = z.strictObject({
    summary: z.strictObject({
        runnerOverheadWallTimeMicroseconds: z.number(),
        testExecutionWallTimeMicroseconds: z.number(),
        totalWallTimeMicroseconds: z.number()
    }),
    precise: preciseSchema
        .nullable()
});

const leakCheckSchema = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('observed') }),
    z.strictObject({ kind: z.literal('unavailable'), reason: z.string() })
]);
export const leakDiagnosticsSchema = z.strictObject({ activeResources: leakCheckSchema, promises: leakCheckSchema });
