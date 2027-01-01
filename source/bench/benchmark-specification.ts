import type { BodyImplementation } from '../test-backbone/test-body.ts';
import type { WorkloadParameters } from '../test-backbone/workload-parameters.ts';
import type {
    BenchmarkDefinitionSummary,
    BenchmarkLifecyclePolicy,
    SamplingPolicy
} from '../engine/benchmark-result.ts';
import type { BenchmarkTimelinePolicy } from '../engine/benchmark-timeline.ts';
import type { AuthoringAnnotations, AuthoringControls } from '../packages/test/authoring-test-data.ts';
import type { AuthoredBudgets } from './benchmark-budget-resolution.ts';
import type { BenchmarkMeasurement } from './measurement-definition.ts';

export type AuthoredWorkload = {
    readonly name: string;
    readonly parameters: WorkloadParameters;
    readonly budgets: AuthoredBudgets;
};
export type WorkloadSelection = {
    readonly kind: 'named' | 'unnamed';
    readonly workloads: readonly AuthoredWorkload[];
};
export type BenchmarkSpecification = {
    readonly kind: BenchmarkDefinitionSummary['kind'];
    readonly selection: WorkloadSelection;
    readonly measurement: BenchmarkMeasurement;
    readonly timeline: BenchmarkTimelinePolicy | null;
    readonly diagnosticMetrics: readonly string[];
    readonly lifecycle: BenchmarkLifecyclePolicy;
    readonly sampling: SamplingPolicy;
};
export type AuthoredBenchmark = {
    readonly title: string;
    readonly run: BodyImplementation<never, unknown>;
    readonly budgets?: AuthoredBudgets;
    readonly workloads?: readonly AuthoredWorkload[];
    readonly annotations?: AuthoringAnnotations;
    readonly controls?: AuthoringControls;
    readonly diagnosticMetrics?: readonly string[];
    readonly lifecycle?: BenchmarkLifecyclePolicy;
    readonly sampling?: SamplingPolicy;
    readonly timeline?: BenchmarkTimelinePolicy;
};
export type BenchmarkExecutionDefaults = {
    readonly kind: 'artifact-size' | 'command' | 'function' | 'module';
    readonly measurement: BenchmarkMeasurement;
    readonly lifecycle: BenchmarkLifecyclePolicy;
    readonly sampling: SamplingPolicy;
};

function selectWorkloads(definition: AuthoredBenchmark): WorkloadSelection {
    const { budgets, title, workloads } = definition;
    if (budgets !== undefined && workloads !== undefined) {
        throw new TypeError(
            `Benchmark "${title}" takes either budgets or workloads. Move the budgets into each workload.`
        );
    }
    if (workloads !== undefined) {
        return { kind: 'named', workloads };
    }
    if (budgets === undefined) {
        throw new TypeError(`Benchmark "${title}" requires budgets or workloads.`);
    }
    return { kind: 'unnamed', workloads: [ { name: 'default', parameters: {}, budgets } ] };
}

export function specifyBenchmark(
    definition: AuthoredBenchmark,
    defaults: BenchmarkExecutionDefaults
): BenchmarkSpecification {
    return {
        kind: defaults.kind,
        selection: selectWorkloads(definition),
        measurement: defaults.measurement,
        timeline: definition.timeline ?? null,
        diagnosticMetrics: definition.diagnosticMetrics ?? [],
        lifecycle: definition.lifecycle ?? defaults.lifecycle,
        sampling: definition.sampling ?? defaults.sampling
    };
}
