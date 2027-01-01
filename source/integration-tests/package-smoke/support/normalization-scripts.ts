export const normalizedBenchConfigScript = `
import { defineConfig } from '@overkill-dev/test/config';
export const config = defineConfig({
    profiles: {
        normalized: {
            testFamily: 'benchmark',
            files: { include: ['normalization.bench.mjs'] },
            execution: { processModel: 'worker-pool', workerLifecycle: 'reuse' },
            baselines: { directory: 'references', adapters: [] }
        }
    }
});
`;

export const normalizedBenchFixtureScript = `
import {
    availableMetric, benchmark, defaultSamplingPolicy,
    defineCalibrationResource
} from '@overkill-dev/test/bench';
const lifecycle = { warmupSamples: 0, cooldown: { mode: 'off' }, garbageCollection: 'off' };
const reference = defineCalibrationResource({
    workload: { name: 'reference', parameters: {} }, version: '1', unit: 'ticks', dependencies: {},
    sampling: { ...defaultSamplingPolicy, minimumSamples: 128, maximumSamples: 128 }, lifecycle,
    run(context) {
        const measured = context.measure(() => 200);
        return availableMetric(measured.value, { collector: 'reference', scope: 'region', unit: 'ticks' });
    }
});
export const testNode = benchmark({
    title: 'normalized metric',
    sampling: { ...defaultSamplingPolicy, minimumSamples: 2, maximumSamples: 2 },
    lifecycle,
    run(context) { return { value: context.measure(() => 100).value }; },
    budgets: { value: { maximumRatio: 0.75, relativeTo: reference, statistic: { kind: 'observed-maximum' } } }
});
`;
