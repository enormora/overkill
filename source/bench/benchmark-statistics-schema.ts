import { z } from 'zod/v4';
import type {
    BenchmarkBudgetDefinition,
    BenchmarkBudgetResult,
    BudgetStatistic,
    CalibrationIdentity
} from '../engine/benchmark-result.ts';
import { workloadIdSchema } from '../test-backbone/identity-schema.ts';
import type { MetricReading } from '../engine/benchmark-metrics.ts';

const provenanceSchema = z.strictObject({
    collector: z.string().min(1),
    scope: z.enum([ 'region', 'thread', 'process', 'runtime', 'custom' ]),
    unit: z.string().min(1)
});
export const metricReadingSchema: z.ZodType<MetricReading> = z.discriminatedUnion('availability', [
    z.strictObject({ availability: z.literal('available'), value: z.number(), provenance: provenanceSchema }),
    z.strictObject({ availability: z.literal('unavailable'), reason: z.string().min(1), provenance: provenanceSchema })
]);
const meanSchema = z.strictObject({
    kind: z.literal('mean'),
    range: z.strictObject({ minimum: z.number(), maximum: z.number() })
});
const budgetStatisticSchema: z.ZodType<BudgetStatistic> = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('quantile'), probability: z.number().gt(0).lt(1) }),
    meanSchema,
    z.strictObject({ kind: z.literal('observed-minimum') }),
    z.strictObject({ kind: z.literal('observed-maximum') })
]);
export const metricSummarySchema = z.strictObject({
    count: z.number().int().nonnegative(),
    minimum: z.number().nullable(),
    maximum: z.number().nullable(),
    mean: z.number().nullable(),
    median: z.number().nullable(),
    provenance: z.strictObject({
        collector: z.string(),
        scope: z.enum([ 'region', 'thread', 'process', 'runtime', 'custom' ]),
        unit: z.string()
    }),
    unavailableReasons: z.array(z.string())
});

export const calibrationIdentitySchema: z.ZodType<CalibrationIdentity> = z.strictObject({
    workload: workloadIdSchema,
    version: z.string().min(1),
    unit: z.string().min(1)
});
const budgetDefinitionSchema = z.strictObject({
    metric: z.string(),
    statistic: budgetStatisticSchema,
    minimum: z.number().nullable(),
    maximum: z.number().nullable(),
    relativeTo: calibrationIdentitySchema.nullable()
});
export const benchmarkBudgetDefinitionSchema: z.ZodType<BenchmarkBudgetDefinition> = budgetDefinitionSchema;
export const benchmarkBudgetResultSchema: z.ZodType<BenchmarkBudgetResult> = budgetDefinitionSchema.extend({
    estimate: z.number().nullable(),
    interval: z.strictObject({ lower: z.number().nullable(), upper: z.number().nullable() }),
    precise: z.boolean(),
    decision: z.enum([ 'pass', 'fail', 'undecided', 'unavailable' ])
});
