import type {
    BenchmarkBudgetDefinition,
    BenchmarkNormalizationEvidence,
    ResolvedBenchmarkLifecyclePolicy,
    BenchmarkWorkload,
    SamplingPolicy
} from '../engine/benchmark-result.ts';
import type { ResolvableSourceLocations } from '../assertion-protocol/assertion-node-shape.ts';
import type { BenchmarkScope } from '../test-backbone/test-node.ts';
import type { BenchmarkMeasurement } from './measurement-definition.ts';

export type SamplingSessionInput = {
    readonly normalization: BenchmarkNormalizationEvidence | null;
    readonly lifecycle: ResolvedBenchmarkLifecyclePolicy;
    readonly body: (scope: never) => unknown;
    readonly context: Readonly<Record<string, unknown>>;
    readonly scope: BenchmarkScope;
    readonly workload: BenchmarkWorkload;
    readonly measurement: BenchmarkMeasurement;
    readonly budgets: readonly BenchmarkBudgetDefinition[];
    readonly diagnostics: readonly string[];
    readonly policy: SamplingPolicy;
    readonly locations: ResolvableSourceLocations;
};
