import { runAssignments } from './worker-pool-assigned-run.ts';
import { withWorkerResourceChecks } from './resource-check-client.ts';
import { createWorkerExecute } from './worker-execution-engine.ts';
import { reportThreadChildProcesses } from './worker-pool-child-processes.ts';
import { runResourceOwnerTask, type ResourceOwnerTaskOutput } from './worker-pool-resource-owner-task.ts';
import { runWithWorkerAttachments } from './run-support.ts';
import { captureOutput, suppressOutput } from './worker-pool-output.ts';
import type {
    WorkerPoolCollectionOutput,
    WorkerPoolCommand,
    WorkerPoolRunOutput,
    WorkerTask as WorkerPoolTask
} from './worker-pool-protocol.ts';
import {
    collectOrReportFailure,
    collectTestPlan,
    runObservedWorkerCollection,
    sendCollectedPlan
} from './worker-pool-worker-plan.ts';
import {
    createWorkerTimingClock,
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

async function runCollectionTask(
    task: Extract<WorkerPoolTask, { readonly kind: 'collect'; }>,
    wallClock: WorkerTimingClock,
    runtime: WorkerTaskRuntime
): Promise<WorkerPoolCollectionOutput> {
    const outputCapture = runtime.capture(task, wallClock);

    try {
        return await collectOrReportFailure(async function collectMeasuredWorkerPlan() {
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
        });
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

type WorkerPoolTaskOutput = ResourceOwnerTaskOutput | WorkerPoolCollectionOutput | WorkerPoolRunOutput;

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
    reportThreadChildProcesses();
    return await runWorkerPoolTask(task, {
        clock: createWorkerTimingClock,
        collect: collectTestPlan,
        execute: createWorkerExecute,
        capture: captureOutput,
        suppress: suppressOutput
    });
}
