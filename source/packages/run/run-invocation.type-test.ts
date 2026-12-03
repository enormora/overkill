import type { IsEqual } from 'type-fest';
import { types } from '@overkill-dev/type-test';
import type {
    orchestrator,
    BenchmarkInvocationOptions,
    BenchmarkOrchestrator,
    FreezePolicyInput,
    FrozenMicrotestPolicy,
    ConfiguredRunCommand,
    FrozenRunCommand,
    ResolvedRun,
    RunCommandInput,
    RunInvocationOptions,
    RunInvocationTimingOptions,
    RunOrchestrator,
    RunReporterDeliveryResult,
    RunnerResult
} from './run.entry-point.ts';

export const testNode = types.table({
    title: 'public runner invocation',
    cases: [
        {
            title: 'preserves timing-only methods and adds supervised cancellation',
            assertions: [
                types.equal<IsEqual<typeof orchestrator, RunOrchestrator>, true>(),
                types.equal<
                    IsEqual<
                        typeof orchestrator.freezePolicy,
                        (input: FreezePolicyInput) => Promise<FrozenMicrotestPolicy>
                    >,
                    true
                >(),
                types.equal<
                    IsEqual<
                        typeof orchestrator.resolve,
                        (
                            command: ConfiguredRunCommand | FrozenRunCommand | RunCommandInput,
                            options?: RunInvocationTimingOptions
                        ) => Promise<ResolvedRun>
                    >,
                    true
                >(),
                types.equal<
                    IsEqual<
                        typeof orchestrator.run,
                        (
                            command: ConfiguredRunCommand | FrozenRunCommand | RunCommandInput,
                            options?: RunInvocationOptions | RunInvocationTimingOptions
                        ) => Promise<RunnerResult>
                    >,
                    true
                >(),
                types.equal<
                    IsEqual<
                        RunInvocationOptions,
                        RunInvocationTimingOptions & { readonly signal: AbortSignal | null; }
                    >,
                    true
                >()
            ]
        },
        {
            title: 'preserves benchmark invocation contracts',
            assertions: [
                types.equal<IsEqual<typeof orchestrator.bench, BenchmarkOrchestrator>, true>(),
                types.equal<
                    IsEqual<
                        typeof orchestrator.bench.list,
                        (command: RunCommandInput, options: RunInvocationTimingOptions) => Promise<ResolvedRun>
                    >,
                    true
                >(),
                types.equal<
                    IsEqual<
                        typeof orchestrator.bench.run,
                        (command: RunCommandInput, options: BenchmarkInvocationOptions) => Promise<RunnerResult>
                    >,
                    true
                >(),
                types.equal<
                    IsEqual<
                        typeof orchestrator.bench.runWithReporterDelivery,
                        (
                            command: RunCommandInput,
                            options: BenchmarkInvocationOptions
                        ) => Promise<RunReporterDeliveryResult>
                    >,
                    true
                >()
            ]
        }
    ]
});
