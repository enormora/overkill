import type { BodyReference } from '../test-backbone/body-reference.ts';
import type { AssertAssertionFacade } from '../test-backbone/assertion-facade.ts';
import type { RequireAssertionFacade } from '../test-backbone/require-assertion-facade.ts';
import type { WorkloadParameters } from '../test-backbone/workload-parameters.ts';
import type { BenchmarkLifecyclePolicy, SamplingPolicy } from '../engine/benchmark-result.ts';
import type { BenchmarkTimeline, BenchmarkTimelinePolicy } from '../engine/benchmark-timeline.ts';
import type { MetricReading } from '../engine/benchmark-metrics.ts';
import type { AuthoringAnnotations, AuthoringControls } from '../packages/test/authoring-test-data.ts';
import type { MetricBudget } from './benchmark-budget-definition.ts';

export type BenchmarkMetrics = Readonly<Record<string, MetricReading | number>>;
export type BenchmarkContext<Measure> = {
    readonly assert: AssertAssertionFacade;
    readonly cleanup: (callback: () => Promise<void> | void) => void;
    readonly measure: Measure;
    readonly require: RequireAssertionFacade;
    readonly signal: AbortSignal;
    readonly timeline: BenchmarkTimeline;
};
export type WorkloadBenchmarkContext<Measure, Name extends string, Parameters extends WorkloadParameters> =
    BenchmarkContext<Measure> &
    { readonly workload: { readonly name: Name; readonly parameters: Parameters; }; };
export type MetricBudgets<Metric extends string> = Readonly<
    Partial<Record<Metric, MetricBudget | readonly MetricBudget[]>>
>;
export type BenchmarkWorkloadDefinition<
    Name extends string,
    Parameters extends WorkloadParameters,
    Metric extends string
> = {
    readonly name: Name;
    readonly parameters: Parameters;
    readonly budgets: MetricBudgets<Metric>;
};

type MetricName<Metrics extends BenchmarkMetrics> = NoInfer<string & keyof Metrics>;
type BenchmarkSettings<Metrics extends BenchmarkMetrics> = {
    readonly title: string;
    readonly annotations?: AuthoringAnnotations;
    readonly controls?: AuthoringControls;
    readonly diagnosticMetrics?: readonly MetricName<Metrics>[];
    readonly lifecycle?: BenchmarkLifecyclePolicy;
    readonly sampling?: SamplingPolicy;
    readonly timeline?: BenchmarkTimelinePolicy;
};
type BenchmarkBody<Context, Metrics extends BenchmarkMetrics> =
    BodyReference<Context, BenchmarkMetrics | Promise<BenchmarkMetrics>> |
    ((context: Context) => Metrics | Promise<Metrics>);

export type SingleBenchmarkDefinition<Measure, Metrics extends BenchmarkMetrics> = BenchmarkSettings<Metrics> & {
    readonly budgets: MetricBudgets<MetricName<Metrics>>;
    readonly run: BenchmarkBody<BenchmarkContext<Measure>, Metrics>;
    readonly workloads?: never;
};
export type WorkloadBenchmarkDefinition<
    Measure,
    Metrics extends BenchmarkMetrics,
    Name extends string,
    Parameters extends WorkloadParameters
> = BenchmarkSettings<Metrics> & {
    readonly budgets?: never;
    readonly run: BenchmarkBody<WorkloadBenchmarkContext<Measure, Name, Parameters>, Metrics>;
    readonly workloads: readonly BenchmarkWorkloadDefinition<Name, Parameters, MetricName<Metrics>>[];
};
