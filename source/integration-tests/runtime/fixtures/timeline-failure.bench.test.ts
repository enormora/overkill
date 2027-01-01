import { benchmark, defaultSamplingPolicy } from '../../../packages/bench/bench.entry-point.ts';

export const testNode = benchmark({
    title: 'timeline failure',
    timeline: { maximumEvents: 64 },
    sampling: { ...defaultSamplingPolicy, minimumSamples: 2, maximumSamples: 2 },
    lifecycle: { garbageCollection: 'after-sample', warmupSamples: 0, cooldown: { mode: 'off' } },
    budgets: { value: { maximum: 2 } },
    run(context) {
        context.cleanup(function reset() {
            context.timeline.mark('failure cleanup');
        });
        context.measure(function operation() {
            return 1;
        });
        return context.timeline.span('failed body', function fail() {
            throw new Error('Timeline failure fixture.');
        });
    }
});
