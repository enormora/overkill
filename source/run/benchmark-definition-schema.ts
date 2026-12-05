import { z } from 'zod/v4';
import { normalizationRuleSummarySchema } from '../bench/calibration-evidence.ts';
import type { BenchmarkDefinitionSummary } from '../engine/benchmark-result.ts';
import { budgetStatisticSchema } from '../bench/benchmark-statistics-schema.ts';
import { benchmarkTimelinePolicySchema } from '../bench/timeline-schema.ts';
import { samplingPolicySchema, benchmarkLifecyclePolicySchema } from './benchmark-policy-schema.ts';

const workloadsVariantSchema = z.strictObject({ name: z.string(), parameters: z.record(z.string(), z.json()) });
const workloadsSchema = z.array(workloadsVariantSchema);
const targetSchema = z
    .strictObject({
        name: z.string(),
        version: z.string(),
        scope: z.string(),
        clock: z.string(),
        semantics: z.record(z.string(), z.string())
    });
const metricsSchema = z.array(z.strictObject({
    name: z.string(),
    collector: z.string(),
    scope: z.enum([ 'region', 'thread', 'process', 'runtime', 'custom' ]),
    unit: z.string()
}));
const collectorsVariantSchema = z.strictObject({
    name: z.string(),
    version: z.string().nullable().default(null),
    metrics: metricsSchema
});
const collectorsSchema = z.array(collectorsVariantSchema);
const measurementVariantSchema = z.strictObject({
    mode: z.enum([ 'async', 'sync' ]),
    target: targetSchema
        .nullable()
        .default(null),
    collectors: collectorsSchema
});
const measurementSchema = z.union([
    measurementVariantSchema,
    z.strictObject({ mode: z.literal('process'), instrumentation: z.enum([ 'node', 'off' ]) }),
    z.strictObject({ mode: z.literal('module') })
]);
const budgetsVariantSchema = z.array(z.strictObject({
    metric: z.string(),
    statistic: budgetStatisticSchema,
    minimum: z.number().nullable(),
    maximum: z.number().nullable()
}));
const budgetsSchema = z.record(
    z.string(),
    budgetsVariantSchema
);
export const benchmarkDefinitionSchema: z.ZodType<BenchmarkDefinitionSummary> = z.strictObject({
    timeline: benchmarkTimelinePolicySchema.nullable().default(null),
    normalization: z.record(z.string(), normalizationRuleSummarySchema).default({}),
    lifecycle: benchmarkLifecyclePolicySchema.nullable().default(null),
    kind: z.string(),
    workloads: workloadsSchema,
    measurement: measurementSchema,
    diagnostics: z.array(z.string()),
    budgets: budgetsSchema,
    policy: samplingPolicySchema
});
