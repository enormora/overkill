import { z } from 'zod/v4';
import { benchmarkProfilingRequest } from './benchmark-profiling-context.ts';
import { createRunOperations } from './run-operations.ts';
import type { RunIsolation } from './run-isolation-types.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';
import type {
    BenchmarkBaselineCommand,
    BenchmarkOrchestrator,
    BenchmarkInvocationOptions,
    BenchmarkProfiledInvocationOptions
} from './run-types.ts';
import type { RunInvocationTimingOptions } from './run-timing-collection.ts';

function isProfiledInvocation(options: BenchmarkInvocationOptions): options is BenchmarkProfiledInvocationOptions {
    return Object.hasOwn(options, 'profiling');
}

export function createBenchmarkOrchestrator(
    dependencies: RunOrchestratorDependencies,
    isolation: RunIsolation
): BenchmarkOrchestrator {
    const benchmark = createRunOperations(dependencies, 'bench', isolation);
    const calibration = createRunOperations(dependencies, 'bench-calibrate', isolation);
    function baselineVerb(verb: 'apply' | 'bootstrap' | 'diff' | 'update') {
        return async function executeBaselineVerb(
            command: BenchmarkBaselineCommand,
            options: RunInvocationTimingOptions
        ) {
            const { runBenchmarkBaselineVerb } = await import('./benchmark-baseline-execution.ts');
            return await runBenchmarkBaselineVerb({ command, operations: benchmark, options, verb });
        };
    }
    async function withProfiling<Output>(
        options: BenchmarkInvocationOptions,
        execute: () => Promise<Output>
    ): Promise<Output> {
        if (!isProfiledInvocation(options)) {
            return execute();
        }
        const [ first, ...rest ] = z
            .tuple([ z.enum([ 'cpu', 'heap' ]) ])
            .rest(z.enum([ 'cpu', 'heap' ]))
            .parse(options.profiling.kinds);
        return benchmarkProfilingRequest.run({ kinds: [ first, ...rest ] }, execute);
    }

    return {
        calibrate: calibration.runWithReporterDelivery,
        baseline: {
            apply: baselineVerb('apply'),
            bootstrap: baselineVerb('bootstrap'),
            diff: baselineVerb('diff'),
            async list(command) {
                const { listBenchmarkBaselines } = await import('./benchmark-baseline-operations.ts');
                return await listBenchmarkBaselines(command);
            },
            update: baselineVerb('update')
        },
        list: benchmark.resolve,
        async run(command, options) {
            return await withProfiling(options, async function execute() {
                return await benchmark.run(command, options);
            });
        },
        async runWithReporterDelivery(command, options) {
            return await withProfiling(options, async function execute() {
                return await benchmark.runWithReporterDelivery(command, options);
            });
        }
    };
}
