import { benchmark, defaultSamplingPolicy } from '../../../packages/bench/bench.entry-point.ts';

export const testNode = benchmark({
    title: 'sample cleanup fails',
    sampling: { ...defaultSamplingPolicy, minimumSamples: 2, maximumSamples: 2 },
    lifecycle: { garbageCollection: 'after-sample', warmupSamples: 0, cooldown: { mode: 'off' } },
    budgets: { value: { maximum: 2, statistic: { kind: 'observed-maximum' } } },
    run(context) {
        context.cleanup(function () {
            throw new Error('Sample cleanup failed.');
        });
        return {
            value: context
                .measure(function () {
                    return 1;
                })
                .value
        };
    }
});
