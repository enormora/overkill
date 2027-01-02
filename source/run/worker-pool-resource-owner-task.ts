import { withReplayWire } from './replay-wire.ts';
import { runWithWorkerAttachments } from './run-support.ts';
import { collectAssignmentTestPlan, type AssignmentCollectionRuntime } from './worker-pool-assigned-run.ts';
import type {
    WorkerCompleteResourcesTask as WorkerPoolCompleteResourceOwnerWorkTask,
    WorkerPoolDisposeResourceOutput,
    WorkerDisposeLaneTask as WorkerPoolDisposeLaneLifecycleTask,
    WorkerDisposeResourcesTask as WorkerPoolDisposeRunResourcesTask,
    WorkerResourceTask as WorkerPoolAcquireRunResourcesTask,
    WorkerPoolRunResourceOutput,
    WorkerTask as WorkerPoolTask
} from './worker-pool-protocol.ts';
import {
    prepareLocalOwnerResources,
    acquireWorkerRunResources,
    completeWorkerResourceOwnerWork,
    disposeWorkerLaneLifecycle,
    disposeWorkerRunResources
} from './worker-pool-worker-resources.ts';
import { createWorkerResourceLifecycleTiming, type WorkerTimingClock } from './worker-pool-worker-timing.ts';

export type ResourceOwnerTaskOutput = WorkerPoolDisposeResourceOutput | WorkerPoolRunResourceOutput;

async function acquireRunResources(
    task: WorkerPoolAcquireRunResourcesTask,
    wallClock: WorkerTimingClock,
    runtime: AssignmentCollectionRuntime
): Promise<WorkerPoolRunResourceOutput> {
    const collectedPlan = await collectAssignmentTestPlan(task, wallClock, runtime);

    return await acquireWorkerRunResources(
        task,
        collectedPlan,
        createWorkerResourceLifecycleTiming(task, wallClock)
    );
}

async function disposeRunResources(
    task: WorkerPoolDisposeRunResourcesTask
): Promise<WorkerPoolDisposeResourceOutput> {
    return await disposeWorkerRunResources(task);
}

async function completeResourceOwnerWork(
    task: WorkerPoolCompleteResourceOwnerWorkTask
): Promise<WorkerPoolDisposeResourceOutput> {
    return await completeWorkerResourceOwnerWork(task);
}

async function disposeLaneLifecycle(
    task: WorkerPoolDisposeLaneLifecycleTask
): Promise<WorkerPoolDisposeResourceOutput> {
    return await disposeWorkerLaneLifecycle(task);
}

export async function runResourceOwnerTask(
    task: Exclude<WorkerPoolTask, { readonly kind: 'collect' | 'run'; }>,
    wallClock: WorkerTimingClock,
    runtime: AssignmentCollectionRuntime
): Promise<ResourceOwnerTaskOutput> {
    if (task.kind === 'acquire-run-resources') {
        return await withReplayWire(task.command.replay, async function restoreOwnerResources() {
            return await acquireRunResources(task, wallClock, runtime);
        });
    }

    if (task.kind === 'dispose-run-resources') {
        return await disposeRunResources(task);
    }

    if (task.kind === 'complete-resource-owner-work') {
        return await completeResourceOwnerWork(task);
    }

    if (task.kind === 'dispose-lane-lifecycle') {
        return await disposeLaneLifecycle(task);
    }

    return await runWithWorkerAttachments(
        task.attachmentEndpoint,
        task.lifecycle.token,
        async function prepareOwnerEvidence() {
            return {
                runnerErrors: await prepareLocalOwnerResources(task.lifecycle, task.work, task.attempt) ?? []
            };
        }
    );
}
