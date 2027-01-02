import { asyncMeasurementStrategy, measurementStrategy } from './measurement-strategy.ts';
import { withMeasurementTarget, type MeasurementTarget } from './measurement-target.ts';
import type {
    AsynchronousMeasure,
    AsyncMeasurementStrategy,
    AsyncMetricCollector,
    MeasurementStrategy,
    MetricCollector,
    SynchronousMeasure
} from './measurement-types.ts';

export type FunctionCollector = AsyncMetricCollector | MetricCollector;
type CollectedMetric<Collector extends FunctionCollector> = Collector['metrics'][number]['name'];
export type FunctionMeasure<Collector extends FunctionCollector> =
    [Extract<Collector, { readonly mode: 'async'; }>] extends [never] ? SynchronousMeasure<CollectedMetric<Collector>>
        : AsynchronousMeasure<CollectedMetric<Collector>>;
export type WithoutCollectors = { readonly collectors?: never; readonly target?: MeasurementTarget; };
export type WithCollectors<Collector extends FunctionCollector> = {
    readonly collectors: readonly Collector[];
    readonly target?: MeasurementTarget;
};
export type FunctionMeasurementSettings = {
    readonly collectors?: readonly FunctionCollector[];
    readonly target?: MeasurementTarget;
};

function isSynchronous(collector: FunctionCollector): collector is MetricCollector {
    return collector.mode === 'sync';
}

function collectingStrategy(collectors: readonly FunctionCollector[]): AsyncMeasurementStrategy | MeasurementStrategy {
    return collectors.every(isSynchronous) ? measurementStrategy(collectors) : asyncMeasurementStrategy(collectors);
}

export function functionMeasurement(
    settings: FunctionMeasurementSettings
): AsyncMeasurementStrategy | MeasurementStrategy {
    const strategy = collectingStrategy(settings.collectors ?? []);
    return settings.target === undefined ? strategy : withMeasurementTarget(settings.target, strategy);
}
