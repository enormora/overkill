import { currentResourceCheckBroker, withResourceCheckBroker } from './resource-check-broker.ts';
import {
    type RunAttachmentRecord,
    activeRuntimeAttachments,
    executeWithRuntimeAttachments
} from './runtime-attachment-boundary.ts';
import type { CreatedWorkerPool, RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';
import type { SupervisedRunState } from './supervised-run-state.ts';
import type { ResolvedRun } from './run-types.ts';
import type { RunTimingMeasurement } from './run-timing-collection.ts';
import {
    appendNewLateAssertions,
    finishExecutionWithRuntime,
    finishObservedRuntime
} from './worker-pool-active-run.ts';
import { createEmptyWorkerPoolResult } from './empty-worker-pool-result.ts';
import {
    createWorkerPoolRuntime,
    createWorkerPoolPlacementTraceRecorder,
    workerPoolPlacementPlan,
    type WorkerPoolRunCompletion,
    type WorkerPoolRunRuntime
} from './worker-pool-runtime.ts';

type RunResult = WorkerPoolRunCompletion['result'];

type RunResultFinalizer = (resolvedRun: ResolvedRun, completion: WorkerPoolRunCompletion) => Promise<RunResult>;

export type WorkerPoolExecutionOptions = {
    readonly record: RunAttachmentRecord;
    readonly finalizeResult: RunResultFinalizer;
    readonly timing: RunTimingMeasurement | null;
};

type WorkerPoolExecutionState = WorkerPoolExecutionOptions & {
    readonly collectionRunState: SupervisedRunState;
    readonly createdPool: CreatedWorkerPool | null;
};

async function createRuntime(
    resolvedRun: ResolvedRun,
    dependencies: RunOrchestratorDependencies,
    state: WorkerPoolExecutionState
): Promise<WorkerPoolRunRuntime> {
    const runtime = await createWorkerPoolRuntime({
        attachments: activeRuntimeAttachments(),
        collectionRunnerErrors: resolvedRun.collectionRunnerErrors,
        createdPool: state.createdPool,
        dependencies,
        async finalizeResult(completion): Promise<RunResult> {
            return await state.finalizeResult(resolvedRun, completion);
        },
        resolvedRun,
        runState: state.collectionRunState,
        timing: state.timing
    });
    currentResourceCheckBroker()?.observe(function publishResourceCheckpoint(snapshot) {
        runtime.reporterEvents.add((async function deliverCheckpoint() {
            runtime.runState.recordRunnerErrors(
                await runtime.reporterDelivery.reportEvent({ kind: 'resource-check-progress', snapshot })
            );
        })());
    });
    state.record?.retainPlacementTrace({ entries: runtime.placementTrace.entries() });
    return runtime;
}

async function executeWorkerPoolRunWithoutAttachments(
    resolvedRun: ResolvedRun,
    dependencies: RunOrchestratorDependencies,
    state: WorkerPoolExecutionState
): Promise<RunResult> {
    if (workerPoolPlacementPlan(resolvedRun).units.length === 0) {
        return await createEmptyWorkerPoolResult(
            resolvedRun,
            dependencies,
            state.collectionRunState,
            async function finalizeEmptyResult(result) {
                return await state.finalizeResult(resolvedRun, {
                    placementTrace: createWorkerPoolPlacementTraceRecorder().finish(),
                    result
                });
            }
        );
    }

    const runtime = await createRuntime(resolvedRun, dependencies, state);

    const result = await finishObservedRuntime(runtime, async function executeRuntime() {
        return await finishExecutionWithRuntime(runtime, state.timing);
    }, state.timing);
    await runtime.reporterEvents.wait();
    return appendNewLateAssertions(result, [
        ...runtime.runState.runnerErrors(),
        ...runtime.pool.takeHostRunnerErrors?.() ?? []
    ]);
}

export async function executeWorkerPoolRunWithState(
    resolvedRun: ResolvedRun,
    dependencies: RunOrchestratorDependencies,
    state: WorkerPoolExecutionState
): Promise<RunResult> {
    const executeObservedWorkers = async function executeObservedWorkers(): Promise<RunResult> {
        return await executeWithRuntimeAttachments(
            resolvedRun,
            dependencies,
            async function executeAttachmentWorkers() {
                return await executeWorkerPoolRunWithoutAttachments(resolvedRun, dependencies, state);
            },
            state.record ?? null
        );
    };
    const hasResources = resolvedRun.plan.kind !== 'local' &&
        resolvedRun.plan.collectedPlan.files.some(function resourceFile(file) {
            return file.cases.some(function resourceCase(testCase) {
                return testCase.resourceAttachments.resourceGraph.length > 0;
            });
        });
    return await (hasResources ? withResourceCheckBroker(executeObservedWorkers) : executeObservedWorkers());
}
