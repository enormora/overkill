import { benchmark, defaultSamplingPolicy } from '../../../packages/bench/bench.entry-point.ts';

export const testNode = benchmark({
    title: 'raw metric',
    sampling: { ...defaultSamplingPolicy, minimumSamples: 2, maximumSamples: 2 },
    lifecycle: { garbageCollection: 'off', warmupSamples: 0, cooldown: { mode: 'off' } },
    budgets: { value: { maximum: 200, statistic: { kind: 'observed-maximum' } } },
    run(context) {
        return {
            value: context
                .measure(function rawValue() {
                    return 100;
                })
                .value
        };
    }
});
