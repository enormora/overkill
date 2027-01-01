import {
    calibratedMeasurement,
    cpuCalibration,
    defaultSamplingPolicy,
    type BenchmarkOptions,
    type MetricBudget,
    type ModuleMeasurementStrategy,
    type ProcessMeasurementStrategy
} from '@overkill-dev/test/bench';
import type { PerformanceCase } from '../../benchmarks/performance-cases.ts';

const cpuTimingRule = { calibration: cpuCalibration(), scaling: 'proportional' } as const;
const median = { kind: 'quantile', probability: 0.5 } as const;
const sampling = {
    ...defaultSamplingPolicy,
    minimumSamples: 20,
    maximumSamples: 80,
    relativePrecision: 0.25,
    absolutePrecision: { retainedObjectBytes: 65_536 }
};
export const performanceOptions: BenchmarkOptions = {
    annotations: {},
    controls: {},
    sampling,
    lifecycle: { warmupSamples: 1, cooldown: { mode: 'off' }, garbageCollection: 'off' }
};

export function performanceBudgets(
    workload: Pick<PerformanceCase, 'id' | 'limits'>,
    metrics: readonly string[]
): Readonly<Record<string, MetricBudget>> {
    return Object.fromEntries(metrics.map(function (metric) {
        const maximum = workload.limits[metric];
        if (maximum === undefined) {
            throw new Error(`Missing limit for ${workload.id}/${metric}`);
        }
        return [ metric, { maximum, statistic: median } ];
    }));
}

export function calibrateTimings<const Strategy extends ModuleMeasurementStrategy | ProcessMeasurementStrategy>(
    strategy: Strategy,
    metrics: readonly string[]
): Strategy {
    const timings = metrics.filter(function (name) {
        return /(?:Micro|Milli)seconds$/u.test(name);
    });
    return timings.length === 0
        ? strategy
        : calibratedMeasurement(
            strategy,
            Object.fromEntries(timings.map(function (name) {
                return [ name, cpuTimingRule ];
            }))
        );
}
