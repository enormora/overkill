import { readFile } from 'node:fs/promises';
import {
    calibratedMeasurement,
    cpuCalibration,
    defaultSamplingPolicy,
    type BenchmarkOptions,
    type MetricBudget,
    type ModuleMeasurementStrategy,
    type ProcessMeasurementStrategy
} from '@overkill-dev/test/bench';
import { readReference } from '../../benchmarks/performance-evidence.ts';

const referenceUrl = new URL('../../benchmarks/baselines/shared.json', import.meta.url);
const reference = JSON.parse(await readFile(referenceUrl, 'utf8')) as unknown;
const baseline = readReference(reference);
const cpuTimingRule = { calibration: cpuCalibration(), scaling: 'proportional' } as const;
const median = { kind: 'quantile', probability: 0.5 } as const;
const sampling = {
    ...defaultSamplingPolicy,
    minimumSamples: 20,
    maximumSamples: 20,
    relativePrecision: 0.25,
    absolutePrecision: { retainedHeapBytes: 65_536 }
};
export const performanceOptions: BenchmarkOptions = {
    annotations: {},
    controls: {},
    sampling,
    lifecycle: { warmupSamples: 1, cooldown: { mode: 'off' }, garbageCollection: 'off' }
};

export function performanceBudgets(id: string, metrics: readonly string[]): Readonly<Record<string, MetricBudget>> {
    return Object.fromEntries(metrics.map(function (metric) {
        const maximum = baseline[id]?.[metric];
        if (maximum === undefined) {
            throw new Error(`Missing reference threshold for ${id}/${metric}`);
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
