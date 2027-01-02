import type { TestCase } from '../packages/engine/engine.entry-point.ts';
import type { WorkloadParameters } from '../test-backbone/workload-parameters.ts';
import { authorBenchmark } from './benchmark-authoring.ts';
import type { AuthoredBenchmark } from './benchmark-specification.ts';
import type {
    BenchmarkMetrics,
    SingleBenchmarkDefinition,
    WorkloadBenchmarkDefinition
} from './benchmark-definition.ts';
import { freshProcessLifecyclePolicy } from './benchmark-lifecycle-policy.ts';
import { moduleMeasurement, type ModuleMeasure } from './module-measurement.ts';
import { freshProcessSamplingPolicy } from './sampling-policy.ts';

export function moduleBenchmark<
    Metrics extends BenchmarkMetrics,
    const Name extends string,
    const Parameters extends WorkloadParameters
>(definition: WorkloadBenchmarkDefinition<ModuleMeasure, Metrics, Name, Parameters>): TestCase;
export function moduleBenchmark<Metrics extends BenchmarkMetrics>(
    definition: SingleBenchmarkDefinition<ModuleMeasure, Metrics>
): TestCase;
export function moduleBenchmark(definition: AuthoredBenchmark): TestCase {
    return authorBenchmark(definition, {
        kind: 'module',
        measurement: moduleMeasurement(),
        lifecycle: freshProcessLifecyclePolicy,
        sampling: freshProcessSamplingPolicy
    });
}
