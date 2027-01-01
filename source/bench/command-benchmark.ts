import type { TestCase } from '../packages/engine/engine.entry-point.ts';
import type { WorkloadParameters } from '../test-backbone/workload-parameters.ts';
import { authorBenchmark } from './benchmark-authoring.ts';
import type {
    BenchmarkMetrics,
    SingleBenchmarkDefinition,
    WorkloadBenchmarkDefinition
} from './benchmark-definition.ts';
import { freshProcessLifecyclePolicy } from './benchmark-lifecycle-policy.ts';
import type { AuthoredBenchmark } from './benchmark-specification.ts';
import type { CommandMeasure } from './command-measurement.ts';
import { processMeasurement, type ProcessInstrumentation } from './process-measurement.ts';
import { freshProcessSamplingPolicy } from './sampling-policy.ts';

type Instrumented<Instrumentation extends ProcessInstrumentation> = { readonly instrumentation?: Instrumentation; };

export function commandBenchmark<
    Metrics extends BenchmarkMetrics,
    const Name extends string,
    const Parameters extends WorkloadParameters,
    Instrumentation extends ProcessInstrumentation = 'off'
>(
    definition:
        Instrumented<Instrumentation> &
        WorkloadBenchmarkDefinition<CommandMeasure<NoInfer<Instrumentation>>, Metrics, Name, Parameters>
): TestCase;
export function commandBenchmark<
    Metrics extends BenchmarkMetrics,
    Instrumentation extends ProcessInstrumentation = 'off'
>(
    definition:
        Instrumented<Instrumentation> &
        SingleBenchmarkDefinition<CommandMeasure<NoInfer<Instrumentation>>, Metrics>
): TestCase;
export function commandBenchmark(definition: AuthoredBenchmark & Instrumented<ProcessInstrumentation>): TestCase {
    return authorBenchmark(definition, {
        kind: 'command',
        measurement: processMeasurement({ instrumentation: definition.instrumentation ?? 'off' }),
        lifecycle: freshProcessLifecyclePolicy,
        sampling: freshProcessSamplingPolicy
    });
}
