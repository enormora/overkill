import {
    benchmark,
    defaultBenchmarkLifecyclePolicy,
    defaultSamplingPolicy,
    processMeasurement,
    rawMeasurement,
    suite,
    wallClockMeasurement,
    workload,
    type BenchmarkOptions
} from '../../../packages/bench/bench.entry-point.ts';

const budget = { durationMicroseconds: { maximum: 10_000_000, statistic: { kind: 'observed-maximum' } } } as const;
const options: BenchmarkOptions = {
    annotations: {},
    controls: {},
    lifecycle: { ...defaultBenchmarkLifecyclePolicy, warmupSamples: 1 },
    sampling: { ...defaultSamplingPolicy, minimumSamples: 2, maximumSamples: 2 }
};

function allocateProfiledObjects(): readonly { readonly value: number; }[] {
    return Array.from({ length: 10_000 }, (_, value) => ({ value }));
}

export const testNode = suite('workload profiling', [
    benchmark('worker measurements', {
        kind: 'runtime',
        workloads: [ workload('small', {}), workload('large', {}) ],
        measurement: rawMeasurement(wallClockMeasurement()),
        diagnosticMetrics: [],
        budgets: { small: budget, large: budget },
        measure({ sample }) {
            const measured = sample.measure(allocateProfiledObjects);
            return { durationMicroseconds: measured.metrics.durationMicroseconds };
        }
    }, options),
    benchmark('external command', {
        kind: 'startup',
        workloads: [ workload('small', {}) ],
        measurement: rawMeasurement(processMeasurement({ instrumentation: 'off' })),
        diagnosticMetrics: [],
        budgets: { small: budget },
        async measure({ sample }) {
            const measured = await sample.process({
                command: [ process.execPath, '-e', 'process.exitCode = 0' ],
                cwd: process.cwd(),
                env: null,
                io: { kind: 'pipes' },
                completion: { kind: 'exit', readiness: null, steps: [], expectedExitCodes: [ 0 ] }
            });
            return { durationMicroseconds: measured.metrics.durationMicroseconds };
        }
    }, options)
]);
