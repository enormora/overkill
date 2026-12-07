import { z } from 'zod/v4';
import type { ComparableCalibration } from '../../bench/host-calibration-result.ts';
import { hostReferenceCalibration } from '../../bench/host-calibration.ts';

export { calibrateBenchmarkHost } from '../../bench/host-calibration.ts';

const referenceContextSchema = z
    .strictObject({
        checksum: z.number().int().nonnegative(),
        iterations: z.literal(hostReferenceCalibration.iterations),
        medianMicroseconds: z.number().positive(),
        samplesMicroseconds: z.array(z.number().positive()).length(hostReferenceCalibration.sampleCount),
        workload: z.literal(hostReferenceCalibration.workload)
    })
    .readonly();
type DurationNormalizationInput = {
    readonly actualCalibration: ComparableCalibration;
    readonly baselineCalibration: ComparableCalibration;
    readonly durationMicroseconds: number;
};

export function normalizeBenchmarkDuration(input: DurationNormalizationInput): number {
    if (!Number.isFinite(input.durationMicroseconds) || input.durationMicroseconds < 0) {
        throw new TypeError('Benchmark duration must be a finite, nonnegative number.');
    }
    if (input.actualCalibration.machineClass !== input.baselineCalibration.machineClass) {
        throw new TypeError('Benchmark durations cannot be normalized across machine classes.');
    }
    const actual = referenceContextSchema.parse(input.actualCalibration.context);
    const baseline = referenceContextSchema.parse(input.baselineCalibration.context);
    const normalized = input.durationMicroseconds * (baseline.medianMicroseconds / actual.medianMicroseconds);
    if (!Number.isFinite(normalized)) {
        throw new TypeError('Normalized benchmark duration is not finite.');
    }
    return normalized;
}

export {
    expectedReferenceChecksum as expectedCpuCalibrationChecksum,
    referenceChecksum as runCpuCalibrationWorkload
} from '../../bench/cpu-reference-workload.ts';
export { readCalibrationReferenceReport } from '../../bench/calibration-report.ts';
export type { CalibrationReferenceReport } from '../../bench/calibration-report.ts';

export type { ComparableCalibration, BenchmarkCalibrationResult } from '../../bench/host-calibration-result.ts';

export { metricReadingSchema } from '../../bench/benchmark-statistics-schema.ts';
export { readBenchmarkMachine } from '../../bench/calibration-machine.ts';

export {
    benchmarkTimelinePolicySchema,
    benchmarkTimelineEvidenceSchema,
    benchmarkTimelineReportSchema
} from '../../bench/timeline-schema.ts';

export { readRawBenchmarkSamples } from '../../bench/benchmark-sample-data.ts';
export {
    collectorResultSchema,
    readingAttributionSchema,
    measurementComparisonIdentitySchema,
    measurementEvidenceSchema
} from '../../bench/measurement-evidence-schema.ts';
