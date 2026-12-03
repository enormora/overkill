import {
    collectBenchmarkProfilesForRun,
    finalizeRunEvidence,
    readRunDurationHistory
} from './run-state-finalization.ts';
import {
    createResultFromResolutionError,
    reportCollectionErrorResult
} from './run-collection-error-result.ts';
import type { BenchmarkBaselineSession } from './benchmark-baseline-session.ts';
import {
    createResolvedRunFromCollection,
    type CollectionDurationHistoryIndex
} from './run-collected-resolution.ts';
import type {
    ResolvedRunInput
} from './run-input-resolution.ts';
import {
    assertExpectedDirectEntrypointCollection,
    createExpectedDirectEntrypointPlan,
    createWorkerPoolCommand,
    type IsolatedRunCollectionSource
} from './run-isolated-command.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';
import {
    collectWorkerPoolRun,
    executeWorkerPoolRun,
    runWorkerPoolCommand
} from './worker-pool-run.ts';
import type { CollectedRunPlan, ResolvedRun, RunCommand, RunInvocationOptions } from './run-types.ts';
import {
    type StartedSupervisedExecution,
    createSupervisedResolvedRun,
    createSupervisedRunResult
} from './run-supervised-process.ts';

type RunResult = Awaited<ReturnType<RunOrchestratorDependencies['execute']>>;
type RunCollectionSource = IsolatedRunCollectionSource;
type RunTimingMeasurement = NonNullable<RunInvocationOptions['timing']>;
type CollectedExecution = {
    readonly collectedPlan: CollectedRunPlan;
    readonly runnerErrors: readonly RunResult['runnerErrors'][number][];
};
export type IsolatedRunOptions = {
    readonly record: StartedSupervisedExecution['record'];
    readonly baseline: BenchmarkBaselineSession | null;
    readonly source: RunCollectionSource;
    readonly timing: RunTimingMeasurement | null;
};
const emptyCollectionTimingMetadata = Object.freeze({
    label: null,
    processId: null,
    resource: null,
    workerId: null
});

type ExecutionResolutionInput = {
    readonly allowEmptySelection: boolean;
    readonly collection: CollectedExecution;
    readonly command: RunCommand;
    readonly dependencies: RunOrchestratorDependencies;
    readonly durationHistoryIndex: CollectionDurationHistoryIndex;
    readonly expectedDirectPlan: Awaited<ReturnType<typeof createExpectedDirectEntrypointPlan>>;
    readonly input: ResolvedRunInput;
    readonly planKind: 'supervised' | 'worker-pool';
};

async function createResolvedExecutionRun(resolution: ExecutionResolutionInput): Promise<ResolvedRun> {
    if (resolution.expectedDirectPlan !== null) {
        assertExpectedDirectEntrypointCollection(
            resolution.expectedDirectPlan,
            resolution.collection.collectedPlan
        );
    }

    return await createResolvedRunFromCollection({
        benchmarkPurpose: resolution.input.benchmarkPurpose,
        benchmarkHost: resolution.input.benchmarkHost,
        benchmarkCalibration: resolution.input.benchmarkCalibration,
        benchmarkNormalization: resolution.input.benchmarkNormalization,
        allowEmptySelection: resolution.allowEmptySelection,
        collection: resolution.collection,
        collectAnalysis: null,
        command: resolution.command,
        config: resolution.input.config,
        dependencies: resolution.dependencies,
        durationHistoryIndex: resolution.durationHistoryIndex,
        engine: resolution.input.engine,
        files: resolution.input.files,
        planKind: resolution.planKind,
        profile: resolution.input.profile,
        projectRoot: resolution.input.projectRoot,
        request: resolution.input.request
    });
}

async function readWorkerPoolDurationHistory(
    input: ResolvedRunInput,
    dependencies: RunOrchestratorDependencies
): Promise<CollectionDurationHistoryIndex> {
    const durationHistoryEnabled = input.profile.execution.processModel === 'worker-pool' &&
        input.profile.execution.assignmentPolicy === 'duration-history-balanced';

    if (!durationHistoryEnabled) {
        return null;
    }

    return await readRunDurationHistory(
        dependencies.runtimeStateStore,
        input.projectRoot,
        input.config.runtimeStateDir
    );
}

async function createWorkerPoolResolvedRun(
    command: RunCommand,
    dependencies: RunOrchestratorDependencies,
    input: ResolvedRunInput,
    options: IsolatedRunOptions
): Promise<ResolvedRun> {
    const expected = options.source.kind === 'direct-entrypoint'
        ? await createExpectedDirectEntrypointPlan(command, dependencies, input, options.source)
        : null;
    const collection = await (options.timing?.measureAsync(
        'collection.import',
        emptyCollectionTimingMetadata,
        async function collectTimedWorkerPoolRun() {
            return await collectWorkerPoolRun(
                createWorkerPoolCommand({
                    projectRoot: input.projectRoot,
                    benchmarkNormalization: input.benchmarkNormalization,
                    command,
                    definitionLocationCapture: 'enabled',
                    files: input.files,
                    profile: input.profile,
                    source: options.source
                }),
                dependencies,
                options.timing
            );
        }
    ) ?? collectWorkerPoolRun(
        createWorkerPoolCommand({
            projectRoot: input.projectRoot,
            benchmarkNormalization: input.benchmarkNormalization,
            command,
            definitionLocationCapture: 'enabled',
            files: input.files,
            profile: input.profile,
            source: options.source
        }),
        dependencies,
        null
    ));
    const durationHistoryIndex = await readWorkerPoolDurationHistory(input, dependencies);

    return await createResolvedExecutionRun({
        allowEmptySelection: input.request.lastFailed,
        collection,
        command,
        dependencies,
        durationHistoryIndex,
        expectedDirectPlan: expected,
        input,
        planKind: 'worker-pool'
    });
}

export function createIsolatedResolvedRun(
    command: RunCommand,
    dependencies: RunOrchestratorDependencies,
    input: ResolvedRunInput,
    options: IsolatedRunOptions
): Promise<ResolvedRun> | null {
    if (input.profile.execution.processModel === 'supervised-process') {
        return createSupervisedResolvedRun({
            command,
            dependencies,
            input,
            source: options.source,
            timing: options.timing
        });
    }

    if (input.profile.execution.processModel === 'worker-pool') {
        return createWorkerPoolResolvedRun(command, dependencies, input, options);
    }

    return null;
}

type WorkerPoolRunResultInput = {
    readonly record: StartedSupervisedExecution['record'];
    readonly baseline: BenchmarkBaselineSession | null;
    readonly command: RunCommand;
    readonly dependencies: RunOrchestratorDependencies;
    readonly input: ResolvedRunInput;
    readonly source: RunCollectionSource;
    readonly timing: RunTimingMeasurement | null;
};

type WorkerProfileRun = {
    readonly options: WorkerPoolRunResultInput;
    readonly collection: CollectedExecution | null;
    readonly resolvedRun: ResolvedRun;
    readonly measured: RunResult;
    readonly durationHistoryIndex: CollectionDurationHistoryIndex;
};

async function profileWorkerPoolResult(profile: WorkerProfileRun): Promise<RunResult> {
    const { collection, measured, options, resolvedRun, durationHistoryIndex } = profile;
    if (options.input.profile.testFamily !== 'benchmark' || collection === null) {
        return measured;
    }
    const { command, dependencies, input } = options;
    return await collectBenchmarkProfilesForRun(
        resolvedRun,
        measured,
        async function executeProfile(selection, pass) {
            const { execution } = resolvedRun.facts;
            const workers = execution.processModel === 'worker-pool'
                ? execution.workerCount.resolved
                : input.request.workers;
            const request = {
                ...input.request,
                capture: 'buffered' as const,
                workers,
                selection,
                shard: { index: 1, total: 1 }
            };
            const config = { ...input.config, runtimeStateDir: pass.directory };
            const diagnostic = await createResolvedExecutionRun({
                allowEmptySelection: true,
                collection,
                command: { ...command, config, request },
                dependencies,
                durationHistoryIndex,
                expectedDirectPlan: null,
                input: { ...input, config, request },
                planKind: 'worker-pool'
            });
            return await executeWorkerPoolRun({ ...diagnostic, reporters: [] }, dependencies, {
                record: null,
                timing: null,
                async finalizeResult(_run, completion) {
                    return completion.result;
                }
            });
        },
        { dependencies, record: options.record }
    );
}

async function executeWorkerPoolRunResult(options: WorkerPoolRunResultInput): Promise<RunResult> {
    const { command, dependencies, input, source, timing } = options;
    const expected = source.kind === 'direct-entrypoint'
        ? await createExpectedDirectEntrypointPlan(command, dependencies, input, source)
        : null;
    const durationHistoryIndex = await readWorkerPoolDurationHistory(input, dependencies);
    let collected: CollectedExecution | null = null;

    return await runWorkerPoolCommand(
        createWorkerPoolCommand({
            projectRoot: input.projectRoot,
            benchmarkNormalization: input.benchmarkNormalization,
            command,
            definitionLocationCapture: source.kind === 'direct-entrypoint' ? 'enabled' : 'disabled',
            files: input.files,
            profile: input.profile,
            source
        }),
        dependencies,
        async function createResolvedRunAfterCollection(collection): Promise<ResolvedRun> {
            collected = collection;
            const resolved = await createResolvedExecutionRun({
                allowEmptySelection: true,
                collection,
                command,
                dependencies,
                durationHistoryIndex,
                expectedDirectPlan: expected,
                input,
                planKind: 'worker-pool'
            });
            await options.record?.recordResolvedRun(resolved);
            return resolved;
        },
        {
            record: options.record,
            async finalizeResult(resolvedRun, completion) {
                options.record?.retainPlacementTrace(completion.placementTrace);
                const measured = options.baseline?.prepareResult(completion.result) ?? completion.result;
                const profiled = await profileWorkerPoolResult({
                    options,
                    collection: collected,
                    resolvedRun,
                    measured,
                    durationHistoryIndex
                });
                const finalized = await finalizeRunEvidence(
                    resolvedRun,
                    profiled,
                    timing
                );
                const checkpoint = options.record === null
                    ? finalized
                    : await options.record.checkpointResult(finalized);
                return options.baseline === null ? checkpoint : await options.baseline.finalize(checkpoint);
            },
            timing
        }
    );
}

async function createWorkerPoolRunResult(
    command: RunCommand,
    dependencies: RunOrchestratorDependencies,
    options: IsolatedRunOptions,
    input: ResolvedRunInput
): Promise<RunResult> {
    const { source, timing } = options;
    if (input.profile.execution.processModel !== 'worker-pool') {
        throw new Error('Expected worker-pool profile.');
    }

    try {
        return await executeWorkerPoolRunResult({
            baseline: options.baseline,
            record: options.record,
            command,
            dependencies,
            input,
            source,
            timing
        });
    } catch (error: unknown) {
        return await reportCollectionErrorResult(command, dependencies, createResultFromResolutionError(error, null), {
            timing,
            benchmarkHost: input.benchmarkHost
        });
    }
}

function requiresFreshModules(source: RunCollectionSource): boolean {
    if (source.kind !== 'replay') {
        return false;
    }
    return source.replay.kind === 'record' || source.replay.moduleGraph === 'fresh';
}

export function runIsolatedProcessCommand(
    command: RunCommand,
    dependencies: RunOrchestratorDependencies,
    options: IsolatedRunOptions & { readonly signal: Readonly<AbortSignal> | null; },
    input: ResolvedRunInput
): Promise<RunResult> | null {
    const { processModel } = input.profile.execution;

    if (
        processModel === 'supervised-process' || processModel === 'in-process' && requiresFreshModules(options.source)
    ) {
        return createSupervisedRunResult({
            baseline: options.baseline,
            record: options.record,
            command,
            dependencies,
            input,
            source: options.source,
            timing: options.timing,
            signal: options.signal
        });
    }

    if (processModel === 'worker-pool') {
        return createWorkerPoolRunResult(command, dependencies, options, input);
    }

    return null;
}
