import { z } from 'zod/v4';
import { measurementEvidenceSchema } from '../bench/measurement-evidence-schema.ts';
import { metricSummarySchema, benchmarkBudgetResultSchema } from '../bench/benchmark-statistics-schema.ts';
import { normalizationEvidenceSchema } from '../bench/calibration-evidence.ts';
import type {
    BenchmarkExecutionResult
} from '../engine/benchmark-result.ts';
import { workloadIdSchema } from '../test-backbone/identity-schema.ts';
import { benchmarkTimelineEvidenceSchema } from '../bench/timeline-schema.ts';
import { samplingPolicySchema, legacyLifecyclePolicySchema } from './benchmark-policy-schema.ts';

const resolvedLifecyclePolicySchema = legacyLifecyclePolicySchema.extend({
    garbageCollection: z.enum([ 'off', 'after-sample' ])
});

const rawSamplesSchema = z.strictObject({
    status: z.enum([ 'recorded', 'omitted', 'truncated' ]),
    reference: z.string().nullable(),
    reason: z.string().nullable()
});
const warmupSchema = z.strictObject({
    samples: z.number().int().nonnegative(),
    metrics: z.record(z.string(), metricSummarySchema),
    rawSamples: rawSamplesSchema
});
const cooldownSchema = z.discriminatedUnion('mode', [
    z.strictObject({ mode: z.literal('off') }),
    z.strictObject({
        mode: z.literal('runtime'),
        strategy: z.literal('event-loop-utilization-v1'),
        completed: z.number().int().nonnegative(),
        windows: z.number().int().nonnegative(),
        durationMicroseconds: z.number().nonnegative(),
        lastUtilization: z.number().min(0).max(1).nullable(),
        outcome: z.enum([ 'pending', 'settled', 'timed-out', 'cancelled', 'unavailable' ])
    })
]);
const lifecycleEvidenceSchema = z.strictObject({
    policy: legacyLifecyclePolicySchema,
    warmup: warmupSchema,
    cleanup: z.strictObject({ callbacks: z.number().int().nonnegative(), failures: z.number().int().nonnegative() }),
    cooldown: cooldownSchema
});
const garbageCollectionSchema = z
    .discriminatedUnion('mode', [
        z.strictObject({ mode: z.literal('off') }),
        z.strictObject({
            mode: z.literal('after-sample'),
            completed: z.number().int().nonnegative(),
            failures: z.number().int().nonnegative()
        })
    ]);
const lifecycleResultSchema = lifecycleEvidenceSchema.extend({
    measurement: measurementEvidenceSchema.nullable(),
    policy: resolvedLifecyclePolicySchema,
    garbageCollection: garbageCollectionSchema
        .nullable()
});

export const benchmarkResultSchema: z.ZodType<BenchmarkExecutionResult> = z.strictObject({
    timeline: benchmarkTimelineEvidenceSchema.nullable().default(null),
    normalization: normalizationEvidenceSchema.nullable().default(null),
    lifecycle: lifecycleResultSchema.nullable().default(null),
    workload: workloadIdSchema,
    policy: samplingPolicySchema,
    samples: z.number().int().nonnegative(),
    status: z.enum([ 'sampling', 'complete', 'incomplete' ]),
    assumption: z.literal('independent-stationary-observations'),
    metrics: z.record(z.string(), metricSummarySchema),
    budgets: z.array(benchmarkBudgetResultSchema),
    rawSamples: rawSamplesSchema
});
