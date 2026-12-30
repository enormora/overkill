import { collectAssignmentTestPlan, runAssignments } from './worker-pool-assigned-run.ts';
import { withWorkerResourceChecks } from './resource-check-client.ts';
import {
    prepareLocalOwnerResources,
    acquireWorkerRunResources,
    completeWorkerResourceOwnerWork,
    disposeWorkerLaneLifecycle,
    disposeWorkerRunResources
} from './worker-pool-worker-resources.ts';
import { withReplayWire } from './replay-wire.ts';
import { createWorkerExecute } from './worker-execution-engine.ts';
import { runWithWorkerAttachments } from './run-support.ts';
import { captureOutput, suppressOutput } from './worker-pool-output.ts';
import type {
    WorkerPoolCollection,
    WorkerPoolCommand,
    WorkerCompleteResourcesTask as WorkerPoolCompleteResourceOwnerWorkTask,
    WorkerPoolDisposeResourceOutput,
    WorkerDisposeLaneTask as WorkerPoolDisposeLaneLifecycleTask,
    WorkerDisposeResourcesTask as WorkerPoolDisposeRunResourcesTask,
    WorkerResourceTask as WorkerPoolAcquireRunResourcesTask,
    WorkerPoolRunResourceOutput,
    WorkerPoolRunOutput,
    WorkerTask as WorkerPoolTask
} from './worker-pool-protocol.ts';
import {
    collectTestPlan,
    runObservedWorkerCollection,
    sendCollectedPlan
} from './worker-pool-worker-plan.ts';
import {
    createWorkerTimingClock,
    createWorkerResourceLifecycleTiming,
    measureWorkerSpan,
    postWorkerTimingSpan,
    type WorkerTimingClock
} from './worker-pool-worker-timing.ts';

export type WorkerTaskRuntime = {
    readonly clock: typeof createWorkerTimingClock;
    readonly collect: typeof collectTestPlan;
    readonly execute: typeof createWorkerExecute;
    readonly capture: typeof captureOutput;
    readonly suppress: typeof suppressOutput;
};

async function acquireRunResources(
    task: WorkerPoolAcquireRunResourcesTask,
    wallClock: WorkerTimingClock,
    runtime: WorkerTaskRuntime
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

async function runCollectionTask(
    task: Extract<WorkerPoolTask, { readonly kind: 'collect'; }>,
    wallClock: WorkerTimingClock,
    runtime: WorkerTaskRuntime
): Promise<WorkerPoolCollection> {
    const outputCapture = runtime.capture(task, wallClock);

    try {
        return await measureWorkerSpan(
            task,
            wallClock,
            'worker.import-startup',
            async function collectTimedWorkerPlan() {
                return await runObservedWorkerCollection(async function collectObservedWorkerPlan() {
                    return sendCollectedPlan(await runtime.collect(task.command));
                });
            }
        );
    } finally {
        outputCapture.restore();
        const teardownStartedAtMicroseconds = Number(wallClock.currentMonotonicMicroseconds);
        postWorkerTimingSpan({
            completedAtMicroseconds: Number(wallClock.currentMonotonicMicroseconds),
            kind: 'worker.teardown',
            monotonicTimeOriginUnixEpochMicroseconds: Number(wallClock.monotonicTimeOriginUnixEpochMicroseconds),
            startedAtMicroseconds: teardownStartedAtMicroseconds,
            status: 'success',
            task
        });
        task.port.postMessage({ kind: 'task-messages-completed' }, []);
        task.port.close();
    }
}

function recordWorkerStartup(task: WorkerPoolTask, wallClock: WorkerTimingClock): void {
    const createdAtMicroseconds = Number(wallClock.currentMonotonicMicroseconds);

    postWorkerTimingSpan({
        completedAtMicroseconds: createdAtMicroseconds,
        kind: 'worker.create',
        monotonicTimeOriginUnixEpochMicroseconds: Number(wallClock.monotonicTimeOriginUnixEpochMicroseconds),
        startedAtMicroseconds: createdAtMicroseconds,
        status: 'success',
        task
    });
    const readyAtMicroseconds = Number(wallClock.currentMonotonicMicroseconds);
    postWorkerTimingSpan({
        completedAtMicroseconds: readyAtMicroseconds,
        kind: 'worker.ready',
        monotonicTimeOriginUnixEpochMicroseconds: Number(wallClock.monotonicTimeOriginUnixEpochMicroseconds),
        startedAtMicroseconds: readyAtMicroseconds,
        status: 'success',
        task
    });
}

type WorkerPoolTaskOutputs = {
    readonly collect: WorkerPoolCollection;
    readonly disposeResource: WorkerPoolDisposeResourceOutput;
    readonly run: WorkerPoolRunOutput;
    readonly runResource: WorkerPoolRunResourceOutput;
};
type WorkerPoolTaskOutput = WorkerPoolTaskOutputs[keyof WorkerPoolTaskOutputs];

async function runResourceOwnerTask(
    task: Exclude<WorkerPoolTask, { readonly kind: 'collect' | 'run'; }>,
    wallClock: WorkerTimingClock,
    runtime: WorkerTaskRuntime
): Promise<WorkerPoolTaskOutput> {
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

async function runWorkerTask(
    task: Exclude<WorkerPoolTask, { readonly kind: 'collect'; }>,
    wallClock: WorkerTimingClock,
    runtime: WorkerTaskRuntime
): Promise<WorkerPoolTaskOutput> {
    return task.kind === 'run'
        ? await runAssignments(task, wallClock, runtime)
        : await runResourceOwnerTask(task, wallClock, runtime);
}

async function runClosableTask(
    task: Exclude<WorkerPoolTask, { readonly kind: 'collect'; }>,
    wallClock: WorkerTimingClock,
    runtime: WorkerTaskRuntime
): Promise<WorkerPoolTaskOutput> {
    try {
        return await runWorkerTask(task, wallClock, runtime);
    } finally {
        const teardownStartedAtMicroseconds = Number(wallClock.currentMonotonicMicroseconds);
        postWorkerTimingSpan({
            completedAtMicroseconds: Number(wallClock.currentMonotonicMicroseconds),
            kind: 'worker.teardown',
            monotonicTimeOriginUnixEpochMicroseconds: Number(wallClock.monotonicTimeOriginUnixEpochMicroseconds),
            startedAtMicroseconds: teardownStartedAtMicroseconds,
            status: 'success',
            task
        });
        task.port.postMessage({ kind: 'task-messages-completed' }, []);
        task.port.close();
    }
}

function taskHasAttachmentCommand(
    task: WorkerPoolTask
): task is Extract<WorkerPoolTask, { readonly command: WorkerPoolCommand; }> {
    return Object.hasOwn(task, 'command');
}

function attachmentTaskCommand(task: WorkerPoolTask): WorkerPoolCommand | null {
    return taskHasAttachmentCommand(task) ? task.command : null;
}

export async function runWorkerPoolTask(
    task: WorkerPoolTask,
    runtime: WorkerTaskRuntime
): Promise<WorkerPoolTaskOutput> {
    const wallClock = runtime.clock();

    recordWorkerStartup(task, wallClock);

    const command = attachmentTaskCommand(task);
    return await withWorkerResourceChecks(
        task.kind === 'collect' ? null : task.lifecycle.endpoint,
        async function runObservedTask() {
            return await runWithWorkerAttachments(
                command?.attachmentEndpoint ?? null,
                task.kind === 'collect' ? null : task.lifecycle.token,
                async function executeAttachmentTask() {
                    return task.kind === 'collect'
                        ? await runCollectionTask(task, wallClock, runtime)
                        : await runClosableTask(task, wallClock, runtime);
                }
            );
        }
    );
}

export async function runTask(task: WorkerPoolTask): Promise<WorkerPoolTaskOutput> {
    return await runWorkerPoolTask(task, {
        clock: createWorkerTimingClock,
        collect: collectTestPlan,
        execute: createWorkerExecute,
        capture: captureOutput,
        suppress: suppressOutput
    });
}
