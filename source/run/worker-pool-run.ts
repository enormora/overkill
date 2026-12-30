import { appendNewLateAssertions, emptyWorkerPoolTimingMetadata } from './worker-pool-active-run.ts';
import type { RunResult } from './run-engine-primitives.ts';
import type { CreatedWorkerPool, RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';
import { createSupervisedRunState } from './supervised-run-state.ts';
import type { ResolvedRun } from './run-types.ts';
import { collectInWorkerPool, type WorkerPoolCollectionResult } from './worker-pool-collection.ts';
import { withWorkerCompileCache } from './worker-compile-cache.ts';
import { withPreparedWorkerHost } from './prepared-worker-host.ts';
import type { WorkerPoolCommand } from './worker-pool-protocol.ts';
import { executeWorkerPoolRunWithState, type WorkerPoolExecutionOptions } from './worker-pool-run-execution.ts';

type WorkerPoolCommandExecutionOptions = WorkerPoolExecutionOptions & { readonly prepareAdditionalHost: boolean; };

type RunTimingMeasurement = NonNullable<WorkerPoolExecutionOptions['timing']>;

export async function collectWorkerPoolRun(
    command: WorkerPoolCommand,
    dependencies: RunOrchestratorDependencies,
    timing: RunTimingMeasurement | null = null
): Promise<WorkerPoolCollectionResult> {
    return await collectInWorkerPool({
        command,
        createdPool: null,
        dependencies,
        runState: createSupervisedRunState('first-failure-and-final', command.failureArtifacts.capturedOutputBytes),
        timing
    });
}

export async function executeWorkerPoolRun(
    resolvedRun: ResolvedRun,
    dependencies: RunOrchestratorDependencies,
    options: WorkerPoolExecutionOptions
): Promise<RunResult> {
    return await executeWorkerPoolRunWithState(resolvedRun, dependencies, {
        ...options,
        collectionRunState: createSupervisedRunState(
            'first-failure-and-final',
            resolvedRun.facts.execution.failureArtifacts.capturedOutputBytes
        ),
        createdPool: null
    });
}

async function destroyCommandPool(
    pool: CreatedWorkerPool | null,
    timing: RunTimingMeasurement | null
): Promise<void> {
    if (pool !== null) {
        await (timing?.measureAsync(
            'worker-pool.shutdown',
            emptyWorkerPoolTimingMetadata,
            async function destroyTimedCollectionWorkerPool() {
                await pool.destroy();
            }
        ) ?? pool.destroy());
    }
}

function createHostedCommandPool(
    command: WorkerPoolCommand,
    dependencies: RunOrchestratorDependencies,
    timing: RunTimingMeasurement | null
): CreatedWorkerPool | null {
    const timingOption = timing === null ? {} : { timing };
    const poolOptions = {
        cwd: command.cwd,
        hostProcess: command.hostProcess,
        testFamily: command.testFamily,
        ...timingOption,
        workerCount: 1,
        workerLifecycle: command.workerLifecycle
    };
    return command.hostProcess.kind === 'child'
        ? timing?.measure(
            'worker-pool.start',
            emptyWorkerPoolTimingMetadata,
            function createTimedHostedWorkerPool() {
                return dependencies.createWorkerPool(poolOptions);
            }
        ) ?? dependencies.createWorkerPool(poolOptions)
        : null;
}

async function collectAndRunWorkerPoolCommand(
    command: WorkerPoolCommand,
    dependencies: RunOrchestratorDependencies,
    createResolvedRun: (collection: WorkerPoolCollectionResult) => Promise<ResolvedRun>,
    options: WorkerPoolExecutionOptions
): Promise<RunResult> {
    const collectionRunState = createSupervisedRunState(
        'first-failure-and-final',
        command.failureArtifacts.capturedOutputBytes
    );
    const pool = createHostedCommandPool(command, dependencies, options.timing);
    const result = await (async function runWithCollection(): Promise<RunResult> {
        try {
            const collection = await collectInWorkerPool({
                command,
                createdPool: pool,
                dependencies,
                runState: collectionRunState,
                timing: options.timing
            });
            return await executeWorkerPoolRunWithState(await createResolvedRun(collection), dependencies, {
                ...options,
                collectionRunState,
                createdPool: pool
            });
        } finally {
            await destroyCommandPool(pool, options.timing);
        }
    })();
    return appendNewLateAssertions(result, pool?.takeHostRunnerErrors?.() ?? []);
}

export async function runWorkerPoolCommand(
    command: WorkerPoolCommand,
    dependencies: RunOrchestratorDependencies,
    createResolvedRun: (collection: WorkerPoolCollectionResult) => Promise<ResolvedRun>,
    options: WorkerPoolCommandExecutionOptions
): Promise<RunResult> {
    const seedTask = command.workerLifecycle === 'fresh-worker-per-unit' ? 'collect' : 'run';
    return await withWorkerCompileCache(seedTask, async function executeWorkerPoolCommand() {
        return await withPreparedWorkerHost(
            command.hostProcess.kind === 'child' && options.prepareAdditionalHost,
            async function runWithPreparedHost() {
                return await collectAndRunWorkerPoolCommand(command, dependencies, createResolvedRun, options);
            }
        );
    });
}
