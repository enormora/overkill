import { withLateAssertionFallback } from '../test-backbone/late-assertion-delivery.ts';
import { projectTransportResult } from './transport-thrown-evidence.ts';
import { sendWorkerLateAssertion } from './worker-pool-late-assertions.ts';
import { withWorkerResourceChecks } from './resource-check-client.ts';
import {
    prepareLocalOwnerResources,
    acquireWorkerRunResources,
    completeWorkerResourceOwnerWork,
    disposeWorkerLaneLifecycle,
    disposeWorkerRunResources,
    executeWithWorkerResources
} from './worker-pool-worker-resources.ts';
import { createWorkerResourceAttemptPolicy } from './worker-resource-attempt-policy.ts';
import { resolveDebugSelection } from './run-debug.ts';
import { withReplayWire, wirePropertyCorpus } from './replay-wire.ts';
import { createWorkerExecute, createWorkerProcessUsageTracker } from './worker-execution-engine.ts';
import {
    composeRunRuntimePolicies,
    engineExecution,
    runWithWorkerAttachments
} from './run-support.ts';
import { createRunPermissionRuntimePolicy } from './permission-denial-runtime-policy.ts';
import { withWorkerImplementations } from './worker-implementation-plan.ts';
import {
    captureOutput,
    createWorkerPoolReporter,
    suppressOutput
} from './worker-pool-output.ts';
import type {
    WorkerPoolCollection,
    WorkerPoolCommand,
    WorkerCompleteResourcesTask as WorkerPoolCompleteResourceOwnerWorkTask,
    WorkerPoolAssignedUnit,
    WorkerPoolDisposeResourceOutput,
    WorkerDisposeLaneTask as WorkerPoolDisposeLaneLifecycleTask,
    WorkerDisposeResourcesTask as WorkerPoolDisposeRunResourcesTask,
    WorkerResourceTask as WorkerPoolAcquireRunResourcesTask,
    WorkerPoolRunResourceOutput,
    WorkerPoolRunOutput,
    WorkerRunTask as WorkerPoolRunTask,
    WorkerTask as WorkerPoolTask
} from './worker-pool-protocol.ts';
import {
    collectTestPlan,
    createEmptyAssignmentResult,
    runObservedWorkerCollection,
    selectedWorkerPlan,
    sendCollectedPlan,
    type CollectedWorkerPoolTestPlan
} from './worker-pool-worker-plan.ts';
import {
    createWorkerTimingClock,
    createWorkerResourceLifecycleTiming,
    measureWorkerSpan,
    postWorkerTimingSpan,
    workerPoolWorkerId,
    type WorkerTimingClock
    // eslint-disable-next-line import/max-dependencies -- This orchestration boundary consumes the resource-check protocol directly.
} from './worker-pool-worker-timing.ts';

export type WorkerTaskRuntime = {
    readonly clock: typeof createWorkerTimingClock;
    readonly collect: typeof collectTestPlan;
    readonly execute: typeof createWorkerExecute;
    readonly capture: typeof captureOutput;
    readonly suppress: typeof suppressOutput;
};

type TimedAssignmentPlanTask = WorkerPoolAcquireRunResourcesTask | WorkerPoolRunTask;

function workerProcessBudgets(command: WorkerPoolCommand): WorkerPoolCommand['processBudgets'] {
    return {
        activeResourceCount: command.processBudgets.activeResourceCount,
        javaScriptEngineHeapBytes: command.processBudgets.javaScriptEngineHeapBytes,
        residentSetBytes: null,
        residentSetGrowthBytesPerSecond: null
    };
}

function startedAtIso(startedAtMilliseconds: number): string {
    const startedAt = new Date(startedAtMilliseconds);

    return startedAt.toISOString();
}

async function collectAssignmentTestPlan(
    task: TimedAssignmentPlanTask,
    wallClock: WorkerTimingClock,
    runtime: WorkerTaskRuntime
): Promise<CollectedWorkerPoolTestPlan> {
    const bootstrapOutput = runtime.suppress();

    try {
        return await measureWorkerSpan(
            task,
            wallClock,
            'worker.import-startup',
            async function collectTimedAssignmentTestPlan() {
                return await runObservedWorkerCollection(async function collectObservedAssignmentPlan() {
                    return await runtime.collect(task.command);
                });
            }
        );
    } finally {
        bootstrapOutput.restore();
    }
}

type WorkerAssignment = {
    readonly task: WorkerPoolRunTask;
    readonly wallClock: WorkerTimingClock;
    readonly collectedPlan: CollectedWorkerPoolTestPlan;
    readonly assignedUnit: WorkerPoolAssignedUnit;
};

async function runAssignment(
    input: WorkerAssignment,
    runtime: WorkerTaskRuntime
): Promise<WorkerPoolRunOutput['results'][number]> {
    const { task, wallClock, collectedPlan, assignedUnit } = input;
    const execute = await runtime.execute(task.command, wallClock, collectedPlan.testPlan);

    task.port.postMessage({
        attempt: assignedUnit.attempt,
        kind: 'attempt-started',
        workerId: workerPoolWorkerId()
    }, []);
    const startedAtMicroseconds = Number(wallClock.currentMonotonicMicroseconds);
    const testPlan = selectedWorkerPlan(collectedPlan.testPlan, assignedUnit.work, task);
    const resourceTiming = createWorkerResourceLifecycleTiming(task, wallClock);
    const result = await measureWorkerSpan(
        task,
        wallClock,
        'worker.assign-work',
        async function executeTimedWorkerAssignment() {
            return await withWorkerImplementations(
                `${task.lifecycle.token}:${task.lane}`,
                testPlan,
                async function executeAdmitted(resolved) {
                    return await executeWithWorkerResources(
                        task,
                        collectedPlan,
                        resourceTiming,
                        async function executeScoped(policy) {
                            return await execute(resolved, {
                                debug: resolveDebugSelection(task.command.debug, testPlan.cases),
                                seed: BigInt(task.command.seed),
                                execution: engineExecution(task.command.scheduling, task.command.maxConcurrency),
                                reporters: [ createWorkerPoolReporter(task) ],
                                failureArtifacts: task.command.failureArtifacts,
                                processUsageSamplingIntervalMilliseconds: task
                                    .command
                                    .processUsageSamplingIntervalMilliseconds,
                                retryPolicy: task.command.retryPolicy,
                                processBudgets: workerProcessBudgets(task.command),
                                processUsageTracker: createWorkerProcessUsageTracker(task.command),
                                runtimePolicy: composeRunRuntimePolicies(
                                    createRunPermissionRuntimePolicy(),
                                    createWorkerResourceAttemptPolicy(policy, task, prepareLocalOwnerResources)
                                ),
                                propertyRun: {
                                    corpus: wirePropertyCorpus(task.command.replay),
                                    seed: BigInt(task.command.seed),
                                    projectRoot: task.command.cwd
                                },
                                runFacts: {},
                                startedAt: startedAtIso(task.startedAtMilliseconds),
                                timeoutPolicy: {
                                    hardTimeoutMilliseconds: task.command.hardTimeoutMilliseconds,
                                    timeoutMilliseconds: task.command.timeoutMilliseconds
                                }
                            });
                        }
                    );
                }
            );
        }
    );
    const completedAtMicroseconds = Number(wallClock.currentMonotonicMicroseconds);

    task.port.postMessage(
        {
            durationMicroseconds: Math.max(0, completedAtMicroseconds - startedAtMicroseconds),
            attempt: assignedUnit.attempt,
            kind: 'attempt-completed'
        },
        []
    );

    return { result: projectTransportResult(result, task.command.failureArtifacts), traceUnit: assignedUnit.traceUnit };
}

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

async function runAssignedUnits(
    task: WorkerPoolRunTask,
    wallClock: WorkerTimingClock,
    collectedPlan: CollectedWorkerPoolTestPlan,
    runtime: WorkerTaskRuntime
): Promise<WorkerPoolRunOutput['results']> {
    const results: WorkerPoolRunOutput['results'][number][] = [];

    for (const assignedUnit of task.assignedUnits) {
        results.push(await runAssignment({ task, wallClock, collectedPlan, assignedUnit }, runtime));
    }

    return results;
}

async function runAssignments(
    task: WorkerPoolRunTask,
    wallClock: WorkerTimingClock,
    runtime: WorkerTaskRuntime
): Promise<WorkerPoolRunOutput> {
    const collectedPlan = await collectAssignmentTestPlan(task, wallClock, runtime);

    if (task.assignedUnits.length === 0) {
        return createEmptyAssignmentResult();
    }

    const outputCapture = runtime.capture(task, wallClock);

    try {
        return await withLateAssertionFallback(function forwardLateAssertion(error) {
            sendWorkerLateAssertion(task.lifecycle.token, error);
        }, async function executeAssignments() {
            return { results: await runAssignedUnits(task, wallClock, collectedPlan, runtime) };
        });
    } finally {
        outputCapture.restore();
    }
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
