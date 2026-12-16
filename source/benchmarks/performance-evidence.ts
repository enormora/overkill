import { z } from 'zod/v4';

const referenceVersion = 4;
const hostSchema = z.strictObject({
    platform: z.string(),
    architecture: z.string(),
    node: z.string()
});

const thresholdsSchema = z.record(z.string(), z.record(z.string(), z.number().nonnegative()).readonly()).readonly();
type PerformanceThresholds = z.infer<typeof thresholdsSchema>;

const referenceSchema = z.strictObject({
    version: z.literal(referenceVersion),
    host: hostSchema,
    samples: z.number().int().positive(),
    thresholds: thresholdsSchema
});

export function readReference(input: unknown): PerformanceThresholds {
    return referenceSchema.parse(input).thresholds;
}
