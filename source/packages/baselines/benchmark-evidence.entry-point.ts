import { installNodePlatform } from '../../platform/install-node-platform.ts';

installNodePlatform();

export {
    benchmarkHostAssessmentSchema,
    benchmarkPlacementFactsSchema,
    type BenchmarkHostAssessment,
    type BenchmarkHostCheck,
    type BenchmarkHostSnapshot,
    type BenchmarkPlacementFacts,
    type BenchmarkPlacementLimit,
    type HostReading
} from '../../bench/benchmark-host-snapshot.ts';
export { benchmarkRunFactsSchema, readBenchmarkRunMetadata } from '../../bench/benchmark-run-report.ts';
export { readRawBenchmarkSamples } from '../../bench/benchmark-sample-data.ts';
export { metricNormalizationEvidence } from '../../bench/metric-normalization-evidence.ts';
export { createProcessEvidenceReader, processEvidenceMediaType } from '../../bench/process-evidence-query.ts';
export {
    observationMean,
    observationMedian,
    observationQuantile,
    observationVariance
} from '../../bench/statistical-primitives.ts';
export { benchmarkTimelineMediaType, readBenchmarkTimeline } from '../../bench/timeline-report.ts';
export {
    benchmarkTimelineEvidenceSchema,
    benchmarkTimelinePolicySchema,
    benchmarkTimelineReportSchema
} from '../../bench/timeline-schema.ts';
export {
    benchmarkHostLimitsSchema,
    benchmarkHostPolicySchema,
    percentScale,
    validateNormalizedBenchmarkHostPolicy,
    type BenchmarkHostLimits,
    type BenchmarkHostPolicy
} from '../../config/benchmark-host.ts';
