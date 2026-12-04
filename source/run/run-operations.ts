import type {
    ConfiguredRunCommand,
    RunnerResult,
    RunCollectionSource,
    ResolvedRun,
    RunCommand,
    RunCommandInput,
    FrozenRunCommand,
    RunReporterDeliveryResult,
    RunOperations as CommandOperations
} from './run-types.ts';
import {
    readResolvedRunInput,
    resolveRunRequestSeed,
    type RunExecutionInvocation,
    type RunInvocation
} from './run-input-resolution.ts';
import type { RunInvocationRouting, RunIsolation } from './run-isolation-types.ts';
import { executeRunCommand } from './run-execution.ts';
import { prepareRunCommand, withRunCommandModuleBoundary } from './frozen-run-command.ts';
import { readRunCancellation } from './run-cancellation.ts';
import { inspectLocalResolvedRun } from './run-local-resolution.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';
import { withRunFailureFollowUp } from './run-failure-follow-up.ts';
import {
    createRunTimingMeasurement,
    emptyTimingSpanMetadata,
    type RunInvocationTimingOptions,
    type RunTimingMeasurement
} from './run-timing-collection.ts';

type DirectEntrypointRunCollectionSource = Extract<RunCollectionSource, { readonly kind: 'direct-entrypoint'; }>;

export type DirectEntrypointRunner = (
    command: RunCommand,
    source: DirectEntrypointRunCollectionSource,
    options?: RunInvocationTimingOptions
) => Promise<RunReporterDeliveryResult>;

async function createResolvedRun(
    invocation: RunInvocation,
    dependencies: RunOrchestratorDependencies,
    timing: RunTimingMeasurement | null,
    routing: RunInvocationRouting
): Promise<ResolvedRun> {
    const { source, isolation } = routing;
    const seededCommand = {
        ...invocation.command,
        request: resolveRunRequestSeed(invocation.command.request, dependencies.createSeed)
    };
    const input = await (timing?.measureAsync(
        'profile.resolve',
        emptyTimingSpanMetadata(),
        async function readTimedResolvedRunInput() {
            return await readResolvedRunInput({ ...invocation, command: seededCommand }, dependencies, source);
        }
    ) ?? readResolvedRunInput({ ...invocation, command: seededCommand }, dependencies, source));
    const resolvedCommand = { ...seededCommand, config: input.config, engine: input.engine, request: input.request };
    const isolatedRun = isolation.resolve(resolvedCommand, dependencies, input, {
        baseline: null,
        record: null,
        source,
        timing
    });

    if (isolatedRun !== null) {
        return await isolatedRun;
    }

    const resolved = await (timing?.measureAsync(
        'resolution.freeze',
        emptyTimingSpanMetadata(),
        async function createTimedLocalResolvedRun() {
            return await inspectLocalResolvedRun(resolvedCommand, dependencies, input, source);
        }
    ) ?? inspectLocalResolvedRun(resolvedCommand, dependencies, input, source));
    return resolved;
}

function invocationTiming(
    options: RunInvocationTimingOptions | undefined,
    dependencies: RunOrchestratorDependencies
): RunTimingMeasurement {
    return options?.timing ?? createRunTimingMeasurement(dependencies.wallClock);
}

async function runCommand(
    invocation: RunExecutionInvocation,
    dependencies: RunOrchestratorDependencies,
    timing: RunTimingMeasurement,
    routing: RunInvocationRouting
): Promise<RunnerResult> {
    return await withRunFailureFollowUp(invocation.namespace, routing.source, async function executeInvocation() {
        return await executeRunCommand(
            {
                ...invocation,
                command: {
                    ...invocation.command,
                    request: resolveRunRequestSeed(invocation.command.request, dependencies.createSeed)
                }
            },
            dependencies,
            timing,
            routing
        );
    });
}

export type RunOperations = CommandOperations<ConfiguredRunCommand | FrozenRunCommand | RunCommandInput>;

export function createRunOperations(
    dependencies: RunOrchestratorDependencies,
    namespace: RunInvocation['namespace'],
    isolation: RunIsolation
): RunOperations {
    return {
        async resolve(command, options) {
            return await withRunCommandModuleBoundary(command, async function collectBoundedRun() {
                const prepared = await prepareRunCommand(command, namespace, dependencies);
                return await createResolvedRun(
                    { command: prepared.command, namespace },
                    dependencies,
                    invocationTiming(options, dependencies),
                    { source: prepared.source, isolation }
                );
            });
        },

        async run(command, options) {
            const signal = readRunCancellation(command, namespace, options);
            return await withRunCommandModuleBoundary(command, async function executeBoundedRun() {
                const prepared = await prepareRunCommand(command, namespace, dependencies);
                return await runCommand(
                    { command: prepared.command, namespace, signal },
                    dependencies,
                    invocationTiming(options, dependencies),
                    { source: prepared.source, isolation }
                );
            });
        },

        async runWithReporterDelivery(command, options) {
            const signal = readRunCancellation(command, namespace, options);
            return await withRunCommandModuleBoundary(command, async function deliverBoundedRun() {
                const prepared = await prepareRunCommand(command, namespace, dependencies);
                const timing = invocationTiming(options, dependencies);
                const delivery = await dependencies.reporterDispatcher.trackRunnerErrorDelivery(
                    async function runAndTrackReporterDelivery() {
                        return await runCommand(
                            { command: prepared.command, namespace, signal },
                            dependencies,
                            timing,
                            { source: prepared.source, isolation }
                        );
                    }
                );

                return {
                    deliveredRunnerErrors: delivery.deliveredRunnerErrors,
                    result: delivery.result,
                    undeliveredRunnerErrors: delivery.undeliveredRunnerErrors
                };
            });
        }
    };
}

export function createDirectEntrypointRunner(
    dependencies: RunOrchestratorDependencies,
    isolation: RunIsolation
): DirectEntrypointRunner {
    return async function runDirectEntrypoint(command, source, options) {
        const timing = invocationTiming(options, dependencies);
        const delivery = await dependencies.reporterDispatcher.trackRunnerErrorDelivery(
            async function runAndTrackReporterDelivery() {
                return await runCommand(
                    { command, namespace: 'test', signal: null },
                    dependencies,
                    timing,
                    { source, isolation }
                );
            }
        );

        return {
            deliveredRunnerErrors: delivery.deliveredRunnerErrors,
            result: delivery.result,
            undeliveredRunnerErrors: delivery.undeliveredRunnerErrors
        };
    };
}
