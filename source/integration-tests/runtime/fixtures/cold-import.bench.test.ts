import { defaultSamplingPolicy, defaultBenchmarkLifecyclePolicy } from '../../../packages/bench/bench.entry-point.ts';
import { moduleBenchmark } from '../../../bench/module-benchmark.ts';

export const testNode = moduleBenchmark({
    title: 'cold module graph',
    timeline: { maximumEvents: 4096 },
    lifecycle: { ...defaultBenchmarkLifecyclePolicy, warmupSamples: 1 },
    sampling: { ...defaultSamplingPolicy, minimumSamples: 2, maximumSamples: 2 },
    budgets: { durationMicroseconds: { maximum: 5_000_000, statistic: { kind: 'observed-maximum' } } },
    diagnosticMetrics: [ 'processStartupMilliseconds' ],
    async run(context) {
        context.timeline.mark('prepared');
        context.cleanup(function () {
            context.timeline.mark('reset');
        });
        const imported = await context.timeline.span('authored import', async function () {
            return await context.measure({
                kind: 'import',
                url: new URL('./cold-module.test.ts', import.meta.url)
            });
        });
        return {
            durationMicroseconds: imported.metrics.durationMicroseconds,
            processStartupMilliseconds: imported.metrics.processStartupMilliseconds
        };
    }
});
