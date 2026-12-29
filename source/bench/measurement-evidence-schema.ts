import { z } from 'zod/v4';
import { workIdSchema } from '../test-backbone/identity-schema.ts';
import type {
    MeasurementEvidence,
    ReadingAttribution,
    CollectorResult,
    MeasurementComparisonIdentity
} from '../engine/measurement-evidence.ts';
import { metricReadingSchema } from './benchmark-statistics-schema.ts';

const measurementTargetIdentitySchema = z.strictObject({
    semantics: z.record(z.string(), z.string()),
    name: z.string().min(1),
    version: z.string().min(1),
    scope: z.string().min(1),
    clock: z.string().min(1),
    instance: z.string().min(1),
    document: z.string().nullable()
});
const invocationSchema = z.strictObject({
    execution: z.string().min(1),
    work: workIdSchema,
    attempt: z.strictObject({ index: z.number().int().nonnegative() }),
    phase: z.enum([ 'measured', 'warmup' ]),
    index: z.number().int().nonnegative()
});
export const readingAttributionSchema: z.ZodType<ReadingAttribution> = z.strictObject({
    invocation: invocationSchema,
    target: measurementTargetIdentitySchema
});
const incompleteSchema = z.strictObject({ kind: z.literal('incomplete'), reasons: z.array(z.string()) });
const completenessSchema = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('complete') }),
    incompleteSchema
]);
export const collectorResultSchema: z.ZodType<CollectorResult> = z.strictObject({
    invocation: invocationSchema,
    target: measurementTargetIdentitySchema,
    completeness: completenessSchema,
    readings: z.record(z.string(), metricReadingSchema)
});
const metricsSchema = z.array(z.strictObject({
    name: z.string(),
    collector: z.string(),
    scope: z.enum([ 'custom', 'process', 'region', 'runtime', 'thread' ]),
    unit: z.string()
}));
const collectorsVariantSchema = z.strictObject({
    name: z.string(),
    version: z.string(),
    metrics: metricsSchema
});
const collectorsSchema = z.array(
    collectorsVariantSchema
);
export const measurementComparisonIdentitySchema: z.ZodType<MeasurementComparisonIdentity> = z.strictObject({
    target: measurementTargetIdentitySchema.omit({ instance: true, document: true }),
    collectors: collectorsSchema
});
const collectors2Schema = z.array(z.strictObject({
    name: z.string(),
    version: z.string(),
    result: collectorResultSchema.nullable()
}));
const invocationsVariantSchema = z.strictObject({
    invocation: invocationSchema,
    target: measurementTargetIdentitySchema,
    collectors: collectors2Schema,
    status: z.enum([ 'complete', 'incomplete' ]),
    errors: z.array(z.string()),
    durationMicroseconds: z.number().nonnegative().nullable(),
    lifecycleMicroseconds: z.number().nonnegative().nullable()
});
const invocationsSchema = z.array(invocationsVariantSchema);
export const measurementEvidenceSchema: z.ZodType<MeasurementEvidence> = z.strictObject({
    identity: measurementComparisonIdentitySchema,
    version: z.literal(1),
    omitted: z.number().int().nonnegative(),
    invocations: invocationsSchema
});
