import {
    commandBenchmark,
    benchmark,
    suite,
    defaultBenchmarkLifecyclePolicy,
    defaultSamplingPolicy
} from '../../../packages/bench/bench.entry-point.ts';

const budget = { durationMicroseconds: { maximum: 10_000_000, statistic: { kind: 'observed-maximum' } } } as const;
const options = {
    lifecycle: { ...defaultBenchmarkLifecyclePolicy, warmupSamples: 1 },
    sampling: { ...defaultSamplingPolicy, minimumSamples: 2, maximumSamples: 2 }
};

function allocateProfiledObjects(): readonly { readonly value: number; }[] {
    return Array.from({ length: 10_000 }, function (_, value) {
        return { value };
    });
}

export const testNode = suite('workload profiling', [
    benchmark({
        title: 'worker measurements',
        ...options,
        workloads: [
            { name: 'small', parameters: {}, budgets: budget },
            { name: 'large', parameters: {}, budgets: budget }
        ],
        run(context) {
            const measured = context.measure(allocateProfiledObjects);
            return { durationMicroseconds: measured.metrics.durationMicroseconds };
        }
    }),
    commandBenchmark({
        title: 'external command',
        ...options,
        workloads: [ { name: 'small', parameters: {}, budgets: budget } ],
        async run(context) {
            const measured = await context.measure({
                command: process.execPath,
                arguments: [ '-e', 'process.exitCode = 0' ]
            });
            return { durationMicroseconds: measured.metrics.durationMicroseconds };
        }
    })
]);
