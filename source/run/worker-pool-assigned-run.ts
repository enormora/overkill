import { withLateAssertionFallback } from '../test-backbone/late-assertion-delivery.ts';
import { projectTransportResult } from './transport-thrown-evidence.ts';
import { sendWorkerLateAssertion } from './worker-pool-late-assertions.ts';
import { executeWithWorkerResources } from './worker-pool-worker-resources.ts';
import { withWorkerImplementations } from './worker-implementation-plan.ts';
import type { createWorkerExecute } from './worker-execution-engine.ts';
import { createWorkerAssignmentOptions } from './worker-pool-assignment-options.ts';
import type {
    WorkerPoolAssignedUnit,
    WorkerPoolRunOutput,
    WorkerResourceTask as WorkerPoolAcquireRunResourcesTask,
    WorkerRunTask as WorkerPoolRunTask
} from './worker-pool-protocol.ts';
import {
    createEmptyAssignmentResult,
    runObservedWorkerCollection,
    selectedWorkerPlan,
    type collectTestPlan,
    type CollectedWorkerPoolTestPlan
} from './worker-pool-worker-plan.ts';
import {
    createWorkerResourceLifecycleTiming,
    measureWorkerSpan,
    workerPoolWorkerId,
    type WorkerTimingClock
} from './worker-pool-worker-timing.ts';

type WorkerOutputScope = { readonly restore: () => void; };

type WorkerAssignmentRuntime = {
    readonly collect: typeof collectTestPlan;
    readonly execute: typeof createWorkerExecute;
    readonly capture: (task: WorkerPoolRunTask, wallClock: WorkerTimingClock) => WorkerOutputScope;
    readonly suppress: () => WorkerOutputScope;
};

export type AssignmentCollectionRuntime = Pick<WorkerAssignmentRuntime, 'collect' | 'suppress'>;

type TimedAssignmentPlanTask = WorkerPoolAcquireRunResourcesTask | WorkerPoolRunTask;

export async function collectAssignmentTestPlan(
    task: TimedAssignmentPlanTask,
    wallClock: WorkerTimingClock,
    runtime: AssignmentCollectionRuntime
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
    runtime: Pick<WorkerAssignmentRuntime, 'execute'>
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
                            return await execute(
                                resolved,
                                createWorkerAssignmentOptions(task, testPlan, policy)
                            );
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

async function runAssignedUnits(
    task: WorkerPoolRunTask,
    wallClock: WorkerTimingClock,
    collectedPlan: CollectedWorkerPoolTestPlan,
    runtime: WorkerAssignmentRuntime
): Promise<WorkerPoolRunOutput['results']> {
    const results: WorkerPoolRunOutput['results'][number][] = [];

    for (const assignedUnit of task.assignedUnits) {
        results.push(await runAssignment({ task, wallClock, collectedPlan, assignedUnit }, runtime));
    }

    return results;
}

export async function runAssignments(
    task: WorkerPoolRunTask,
    wallClock: WorkerTimingClock,
    runtime: WorkerAssignmentRuntime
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
