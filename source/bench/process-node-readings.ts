import { z } from 'zod/v4';
import type { ReadonlyDeep } from 'type-fest';
import { metricReadingSchema } from '../packages/run/benchmark-calibration.entry-point.ts';

export const nodeProbeMaximumReportBytes = 65_536;
export const nodeProbeIdentitySchema = z.strictObject({ token: z.string(), pid: z.number().int().positive() });

export const nodeChildReadingsSchema = z.strictObject({
    processCpuUserMicroseconds: metricReadingSchema,
    processCpuSystemMicroseconds: metricReadingSchema,
    processCpuTotalMicroseconds: metricReadingSchema,
    residentSetBytes: metricReadingSchema,
    heapUsedBytes: metricReadingSchema,
    processMaximumResidentSetBytes: metricReadingSchema,
    eventLoopDelayMeanMicroseconds: metricReadingSchema,
    eventLoopDelayMaximumMicroseconds: metricReadingSchema,
    eventLoopDelayPercentile95Microseconds: metricReadingSchema,
    eventLoopUtilization: metricReadingSchema
});
export const nodeProbeReportSchema = z.strictObject({
    version: z.literal(1),
    runtime: z.string(),
    observationMicroseconds: z.number().nonnegative(),
    metrics: nodeChildReadingsSchema
});
export type NodeProbeReport = ReadonlyDeep<z.infer<typeof nodeProbeReportSchema>>;
