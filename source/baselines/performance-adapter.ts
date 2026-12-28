import type { WorkId } from '../test-backbone/identity.ts';
import type { RunArtifact } from '../engine/run-result.ts';
import type {
    ComparableCalibration as ComparableCalibrationDefinition
} from '../bench/host-calibration-result.ts';
import type {
    PerformanceBaselineValue as valuesPerformanceBaselineValue,
    PerformanceObservation as valuesPerformanceObservation,
    BaselineDiagnostic as valuesBaselineDiagnostic,
    PerformanceComparison as valuesPerformanceComparison,
    PerformanceProposalInput as valuesPerformanceProposalInput,
    PerformanceMetricReference as valuesPerformanceMetricReference,
    PerformanceMetricScale as valuesPerformanceMetricScale,
    PerformanceMetricComparison as valuesPerformanceMetricComparison
} from './baseline-values.ts';
import type { BaselineJson as SharedBaselineJson } from './baseline-model.ts';

export type BaselineJson = SharedBaselineJson;

export type PerformanceBaselineValue = valuesPerformanceBaselineValue;
export type PerformanceObservation = valuesPerformanceObservation;
export type BaselineDiagnostic = valuesBaselineDiagnostic;
export type PerformanceComparison = valuesPerformanceComparison;
export type PerformanceObservationInput = {
    readonly artifacts: readonly RunArtifact[];
    readonly calibration: ComparableCalibration;
    readonly work: WorkId;
};
export type PerformanceProposalInput = valuesPerformanceProposalInput;
export type PerformanceComparisonInput = {
    readonly actual: PerformanceBaselineValue;
    readonly expected: PerformanceBaselineValue;
};
export type PerformanceBaselineOperations = {
    readonly id: string;
    readonly observe: (input: PerformanceObservationInput) => PerformanceObservation;
    readonly propose: (input: PerformanceProposalInput) => BaselineJson;
    readonly compare: (input: PerformanceComparisonInput) => PerformanceComparison;
};
export type PerformanceMetricReference = valuesPerformanceMetricReference;
export type PerformanceMetricScale = valuesPerformanceMetricScale;
export type PerformanceMetricComparison = valuesPerformanceMetricComparison;
export type ChartedPerformanceBaselineAdapter = PerformanceBaselineOperations & {
    readonly describeMetrics: (input: PerformanceProposalInput) => readonly PerformanceMetricComparison[];
};
export type PerformanceBaselineAdapter = ChartedPerformanceBaselineAdapter | PerformanceBaselineOperations;

export type ComparableCalibration = ComparableCalibrationDefinition;
