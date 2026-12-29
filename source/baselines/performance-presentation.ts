import { z } from 'zod/v4';
import { workIdSchema } from '../test-backbone/identity-schema.ts';
import { comparableCalibrationSchema } from '../bench/calibration-schema.ts';
import type {
    PerformanceObservationEvidence as valuesPerformanceObservationEvidence,
    PerformancePresentation as valuesPerformancePresentation,
    PerformanceBaselineEvidence as valuesPerformanceBaselineEvidence
} from './baseline-values.ts';
import type {
    ChartedPerformanceBaselineAdapter,
    PerformanceBaselineAdapter,
    PerformanceMetricComparison
} from './performance-adapter.ts';

export type PerformanceObservationEvidence = valuesPerformanceObservationEvidence;
export type PerformancePresentation = valuesPerformancePresentation;
export type PerformanceBaselineEvidence = valuesPerformanceBaselineEvidence;
const finite = z.number();
const rangeSchema = z
    .strictObject({
        kind: z.literal('range'),
        minimum: finite.nullable(),
        maximum: finite.nullable()
    })
    .refine(function orderedRange(value) {
        return (value.minimum !== null || value.maximum !== null) &&
            (value.minimum === null || value.maximum === null || value.minimum <= value.maximum);
    }, 'Metric ranges require at least one bound and ordered limits.');
const scaleSchema = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('raw') }),
    z.strictObject({ kind: z.literal('normalized'), description: z.string().min(1) })
]);
const expectedSchema = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('missing') }),
    z.strictObject({ kind: z.literal('value'), value: finite }),
    rangeSchema
]);
const metricSchema: z.ZodType<PerformanceMetricComparison> = z.strictObject({
    name: z.string().min(1),
    unit: z.string().min(1),
    actual: finite.nullable(),
    scale: scaleSchema,
    expected: expectedSchema
});
const metricsSchema = z.array(metricSchema).refine(function uniqueMetrics(metrics) {
    const keys = metrics.map(function metricKey(metric) {
        return JSON.stringify([ metric.name, metric.scale ]);
    });
    const unique = new Set(keys);
    return unique.size === keys.length;
}, 'Chart metric identities must be unique.');
const baselineValueSchema = z.strictObject({ calibration: comparableCalibrationSchema, value: z.json() });
const diagnosticSchema = z.strictObject({ actual: z.json(), expected: z.json(), summary: z.string() });
const comparisonSchema = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('match') }),
    z.strictObject({ kind: z.literal('mismatch'), diagnostics: z.tuple([ diagnosticSchema ]).rest(diagnosticSchema) })
]);
const observationSchema = z.discriminatedUnion('kind', [
    z.strictObject({
        kind: z.literal('observed'),
        actual: baselineValueSchema,
        expected: baselineValueSchema.nullable(),
        comparison: comparisonSchema.nullable()
    }),
    z.strictObject({ kind: z.literal('not-applicable') }),
    z.strictObject({ kind: z.literal('not-evaluated'), reason: z.string() }),
    z.strictObject({ kind: z.literal('error'), reason: z.string() })
]);
const presentationSchema = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('available'), metrics: metricsSchema }),
    z.strictObject({ kind: z.literal('unavailable'), reason: z.string() }),
    z.strictObject({ kind: z.literal('error'), reason: z.string() })
]);
export const performanceEvidenceSchema: z.ZodType<PerformanceBaselineEvidence> = z.strictObject({
    adapter: z.string().min(1),
    work: workIdSchema,
    observation: observationSchema,
    presentation: presentationSchema
});

function hasMetricPresentation(adapter: PerformanceBaselineAdapter): adapter is ChartedPerformanceBaselineAdapter {
    return typeof Reflect.get(adapter, 'describeMetrics') === 'function';
}
export function presentPerformanceMetrics(
    adapter: PerformanceBaselineAdapter,
    observation: PerformanceObservationEvidence
): PerformancePresentation {
    if (observation.kind !== 'observed' || !hasMetricPresentation(adapter)) {
        return { kind: 'unavailable', reason: 'Chart metadata unavailable.' };
    }
    try {
        return { kind: 'available', metrics: metricsSchema.parse(adapter.describeMetrics(observation)) };
    } catch (error: unknown) {
        return { kind: 'error', reason: error instanceof Error ? error.message : String(error) };
    }
}
