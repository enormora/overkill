import { z } from 'zod/v4';
import { rawBenchmarkSamplesVersion, type RawBenchmarkSamples } from '../engine/measurement-evidence.ts';
import { metricReadingSchema } from './benchmark-statistics-schema.ts';
import { readingAttributionSchema } from './measurement-evidence-schema.ts';

const metricsVariantSchema = z.array(
    z.strictObject({ reading: metricReadingSchema, attribution: readingAttributionSchema.nullable() })
);
const metricsSchema = z.record(
    z.string(),
    metricsVariantSchema
);
const attributedSamplesSchema = z.strictObject({
    version: z.literal(rawBenchmarkSamplesVersion),
    metrics: metricsSchema
});
export function readRawBenchmarkSamples(value: unknown): RawBenchmarkSamples {
    return attributedSamplesSchema.parse(value);
}
