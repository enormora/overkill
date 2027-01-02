import {
    benchmark,
    suite,
    type BenchmarkGarbageCollectionRequest,
    defaultSamplingPolicy
} from '../../../packages/bench/bench.entry-point.ts';

function definition(garbageCollection: BenchmarkGarbageCollectionRequest) {
    return benchmark({
        title: garbageCollection,
        lifecycle: { garbageCollection, warmupSamples: 1, cooldown: { mode: 'off' } },
        sampling: { ...defaultSamplingPolicy, minimumSamples: 2, maximumSamples: 2 },
        budgets: { value: { maximum: 2, statistic: { kind: 'observed-maximum' } } },
        diagnosticMetrics: [ 'exposed' ],
        run(context) {
            return {
                value: context
                    .measure(function () {
                        return 1;
                    })
                    .value,
                exposed: typeof globalThis.gc === 'function' ? 1 : 0
            };
        }
    });
}

export const testNode = suite('GC policy', [
    definition('after-sample'),
    definition('off'),
    definition('profile-default')
]);
