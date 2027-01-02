import { suite, test } from '@overkill-dev/test';
import type { RunResult } from '../../../packages/engine/engine.entry-point.ts';
import { commandBenchmark } from '../../../bench/command-benchmark.ts';
import { freshProcessSamplingPolicy } from '../../../bench/sampling-policy.ts';
import { moduleBenchmark } from '../../../bench/module-benchmark.ts';
import { runBenchmark } from '../../../test-support/run-benchmark.ts';

const generousDuration = {
    durationMicroseconds: { maximum: 60_000_000, statistic: { kind: 'observed-maximum' } }
} as const;

type InvocationCounts = { readonly measured: number | undefined; readonly warmup: number | undefined; };

function countInvocations(result: RunResult): InvocationCounts {
    const summary = result.perTest[0]?.benchmark;
    return { measured: summary?.samples, warmup: summary?.lifecycle?.warmup.samples };
}

export const testNode = suite('fresh process benchmark constructors', [
    test('measures a command twenty times after one warmup', async function (scope) {
        const result = await runBenchmark(commandBenchmark({
            title: 'command',
            async run(context) {
                const measured = await context.measure({ command: process.execPath, arguments: [ '--version' ] });
                return measured.metrics;
            },
            budgets: generousDuration
        }));
        scope.assert.deepEqual(countInvocations(result), { measured: 20, warmup: 1 });
        return scope.assert.collect();
    }),
    test('measures an import twenty times after one warmup', async function (scope) {
        const result = await runBenchmark(moduleBenchmark({
            title: 'import',
            async run(context) {
                const url = new URL('../../../bench/command-request.ts', import.meta.url);
                const measured = await context.measure({ kind: 'import', url });
                return measured.metrics;
            },
            budgets: generousDuration
        }));
        scope.assert.deepEqual(countInvocations(result), { measured: 20, warmup: 1 });
        return scope.assert.collect();
    }),
    test('offers no readings from inside a command without instrumentation', async function (scope) {
        let metricNames: ReadonlySet<string> = new Set();
        await runBenchmark(commandBenchmark({
            title: 'command',
            sampling: { ...freshProcessSamplingPolicy, minimumSamples: 2, maximumSamples: 2 },
            lifecycle: { warmupSamples: 0, cooldown: { mode: 'off' }, garbageCollection: 'off' },
            async run(context) {
                const measured = await context.measure({ command: process.execPath, arguments: [ '--version' ] });
                metricNames = new Set(Object.keys(measured.metrics));
                return measured.metrics;
            },
            budgets: generousDuration
        }));
        scope.assert.deepEqual(
            metricNames,
            new Set([
                'cpuTotalMicroseconds',
                'durationMicroseconds',
                'firstOutputMilliseconds',
                'operationsPerSecond',
                'outputBytes',
                'peakResidentSetBytes',
                'startupMilliseconds'
            ])
        );
        return scope.assert.collect();
    })
]);
