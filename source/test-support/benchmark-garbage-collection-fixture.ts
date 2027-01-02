import { createClock } from '@enormora/clock';
import { createExecute } from '../engine/execution.ts';
import { createReporterDispatcher } from '../engine/reporter-dispatcher.ts';
import { createRoot, createTestPlan, type TestCase, type RunResult } from '../packages/engine/engine.entry-point.ts';

import type { BenchmarkExecutionEnvironment } from '../engine/benchmark-environment.ts';
import {
    benchmark,
    type BenchmarkContext,
    type SynchronousMeasure,
    type BenchmarkMetrics,
    type BenchmarkLifecyclePolicy,
    defaultSamplingPolicy
} from '../packages/bench/bench.entry-point.ts';

const epoch = new Date(0);

function ignoreLine(): void {
    return undefined;
}

export function measureConstantValue(
    context: BenchmarkContext<SynchronousMeasure>
): BenchmarkMetrics {
    return {
        value: context
            .measure(function () {
                return 1;
            })
            .value
    };
}

export const shortLifecycle: BenchmarkLifecyclePolicy = {
    garbageCollection: 'after-sample',
    warmupSamples: 1,
    cooldown: { mode: 'off' }
};

export function garbageCollectionBenchmark(
    run: (context: BenchmarkContext<SynchronousMeasure>) => BenchmarkMetrics | Promise<BenchmarkMetrics>,
    lifecycle: BenchmarkLifecyclePolicy,
    timeoutMilliseconds: number
): TestCase {
    return benchmark({
        title: 'garbage collection',
        controls: { timeoutMilliseconds },
        lifecycle,
        sampling: { ...defaultSamplingPolicy, minimumSamples: 2, maximumSamples: 2 },
        budgets: { value: { maximum: 2, statistic: { kind: 'observed-maximum' } } },
        run
    });
}

export async function executeGarbageCollectionBenchmark(
    node: TestCase,
    benchmarkEnvironment: BenchmarkExecutionEnvironment | null
): Promise<RunResult> {
    const wallClock = createClock();
    const execute = createExecute({
        benchmarkEnvironment,
        asyncLeakDiagnostics: 'disabled',
        readActiveResourceTypes() {
            return [];
        },
        wallClock,
        reporterDispatcher: createReporterDispatcher({
            wallClock,
            stderr: { writeLine: ignoreLine },
            stdout: { writeLine: ignoreLine }
        })
    });
    return await execute(
        createTestPlan(createRoot({
            title: 'root',
            children: [ node ],
            annotations: {},
            controls: {}
        })),
        {
            debug: { mode: 'off' },
            execution: { mode: 'serial-in-process' },
            reporters: [],
            retryPolicy: null,
            runFacts: {},
            startedAt: epoch.toISOString(),
            timeoutPolicy: { hardTimeoutMilliseconds: 11_000, timeoutMilliseconds: 10_000 }
        }
    );
}
