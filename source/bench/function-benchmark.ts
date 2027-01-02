import type { TestCase } from '../packages/engine/engine.entry-point.ts';
import type { WorkloadParameters } from '../test-backbone/workload-parameters.ts';
import { authorBenchmark } from './benchmark-authoring.ts';
import type { AuthoredBenchmark } from './benchmark-specification.ts';
import type {
    BenchmarkMetrics,
    SingleBenchmarkDefinition,
    WorkloadBenchmarkDefinition
} from './benchmark-definition.ts';
import { defaultBenchmarkLifecyclePolicy } from './benchmark-lifecycle-policy.ts';
import {
    functionMeasurement,
    type FunctionCollector,
    type FunctionMeasure,
    type FunctionMeasurementSettings,
    type WithCollectors,
    type WithoutCollectors
} from './function-measurement.ts';
import { defaultSamplingPolicy } from './sampling-policy.ts';

export function benchmark<
    Metrics extends BenchmarkMetrics,
    const Name extends string,
    const Parameters extends WorkloadParameters,
    Collector extends FunctionCollector
>(
    definition:
        WithCollectors<Collector> &
        WorkloadBenchmarkDefinition<FunctionMeasure<Collector>, Metrics, Name, Parameters>
): TestCase;
export function benchmark<Metrics extends BenchmarkMetrics, Collector extends FunctionCollector>(
    definition: SingleBenchmarkDefinition<FunctionMeasure<Collector>, Metrics> & WithCollectors<Collector>
): TestCase;
export function benchmark<
    Metrics extends BenchmarkMetrics,
    const Name extends string,
    const Parameters extends WorkloadParameters
>(
    definition: WithoutCollectors & WorkloadBenchmarkDefinition<FunctionMeasure<never>, Metrics, Name, Parameters>
): TestCase;
export function benchmark<Metrics extends BenchmarkMetrics>(
    definition: SingleBenchmarkDefinition<FunctionMeasure<never>, Metrics> & WithoutCollectors
): TestCase;
export function benchmark(definition: AuthoredBenchmark & FunctionMeasurementSettings): TestCase {
    return authorBenchmark(definition, {
        kind: 'function',
        measurement: functionMeasurement(definition),
        lifecycle: defaultBenchmarkLifecyclePolicy,
        sampling: defaultSamplingPolicy
    });
}
