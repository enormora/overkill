import type { BenchmarkScope } from '../test-backbone/test-node.ts';
import type {
    BenchmarkLifecyclePolicy,
    SamplingPolicy,
    CalibrationIdentity,
    CalibrationResult
} from '../engine/benchmark-result.ts';
import type { MetricReading } from '../engine/benchmark-metrics.ts';
import type { BenchmarkTimeline } from '../engine/benchmark-timeline.ts';
import type { WorkloadParameters } from '../test-backbone/workload-parameters.ts';
import type {
    AnyResourceDefinition,
    ResourceContext,
    ResourceCreationContext,
    ResourceDependencies
} from '../packages/resources/resources.entry-point.ts';

export type CalibrationSession = {
    readonly collect: (scope: BenchmarkScope) => Promise<CalibrationResult>;
};
export type CalibrationResource = AnyResourceDefinition & {
    readonly garbageCollection: BenchmarkLifecyclePolicy['garbageCollection'];
    readonly calibration: CalibrationIdentity;
    readonly acquire: (context: never) => CalibrationSession | Promise<CalibrationSession>;
};
export type CalibrationPolicies = {
    readonly sampling?: SamplingPolicy;
    readonly lifecycle?: BenchmarkLifecyclePolicy;
};
export type CalibrationContext<Dependencies extends ResourceDependencies, Measure> = {
    readonly attachments: ResourceCreationContext<Dependencies>['attachments'];
    readonly cleanup: BenchmarkScope['cleanup'];
    readonly dependencies: ResourceContext<Dependencies>;
    readonly measure: Measure;
    readonly signal: AbortSignal;
    readonly timeline: BenchmarkTimeline;
};
export type CalibrationDefinition<Dependencies extends ResourceDependencies, Measure> = CalibrationPolicies & {
    readonly workload: { readonly name: string; readonly parameters: WorkloadParameters; };
    readonly version: string;
    readonly unit: string;
    readonly dependencies: Dependencies;
    readonly run: (context: CalibrationContext<Dependencies, Measure>) => MetricReading | Promise<MetricReading>;
};

export type MetricNormalization = {
    readonly calibration: CalibrationResource;
    readonly scaling: 'inverse' | 'proportional';
};
