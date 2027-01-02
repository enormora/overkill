import { withReplayCancellation } from './replay-cancellation.ts';
import type { WorkerPoolRunRuntime, WorkerPoolTaskRun } from './worker-pool-runtime.ts';
import type {
    PlacementPlan,
    PlacementLane
} from './run-types.ts';
import {
    createTaskFailureContext,
    handleTaskFailure,
    stopAfterHostRunnerErrors,
    stopAfterSurvivingChildProcess,
    type TaskFailureContext
} from './worker-pool-task-failure.ts';
import { createTaskRun, runFileUnit } from './worker-pool-task-run.ts';
import { createWorkDispatcher } from './worker-pool-work-dispatcher.ts';
import type {
    WorkerPoolUnitLease,
    WorkerPoolLeaseMember
} from './worker-pool-dispatch-state.ts';
import {
    recordCancelledHedgedTaskRun,
    recordCompletedTaskResults,
    type HedgedAuthorities
} from './worker-pool-hedged-arbitration.ts';
import {
    validateTaskResults,
    recordBatchStarted,
    clearTaskTimeout,
    finishCompletedLease,
    finishFailedLease,
    recordPlacementRecoveryDecisions,
    startTaskTimeout
} from './worker-pool-task-events.ts';
import {
    acquireWorkerPoolResourceLifecycle,
    completeWorkerPoolResourceMembers,
    disposeWorkerPoolResourceLifecycles,
    type WorkerPoolResourceLifecycle
} from './worker-pool-resource-lifecycle-execution.ts';

type CompletedTaskRuns = {
    readonly push: (taskRun: WorkerPoolTaskRun) => number;
};
type TaskExecutionContext = TaskFailureContext & {
    readonly authorities: HedgedAuthorities;
    readonly resourceLifecycle: WorkerPoolResourceLifecycle;
    readonly startedAtMilliseconds: number;
};

type WorkerLoopContext = TaskExecutionContext & {
    readonly completedTaskRuns: CompletedTaskRuns;
    readonly lane: PlacementLane;
};

type WorkerPoolExecutionContext = TaskExecutionContext & {
    readonly completedTaskRuns: CompletedTaskRuns;
    readonly placementPlan: PlacementPlan;
};

type CreatedWorkerPoolExecutionContext = {
    readonly completedTaskRuns: readonly WorkerPoolTaskRun[];
    readonly context: WorkerPoolExecutionContext;
};

async function recordCompletedTaskRun(
    taskRun: WorkerPoolTaskRun,
    lease: WorkerPoolUnitLease,
    context: TaskExecutionContext
): Promise<void> {
    recordBatchStarted(taskRun, context.runtime);
    const output = await runFileUnit({
        taskRun,
        lane: lease.lane,
        resourceLifecycle: context.resourceLifecycle,
        runtime: context.runtime,
        startedAtMilliseconds: context.startedAtMilliseconds
    });
    validateTaskResults(output, taskRun, context.runtime);
    finishCompletedLease(context.dispatcher, lease);

    const results = output.results.map(function toResult({ result }) {
        return result;
    });
    await recordCompletedTaskResults(context.authorities, results, taskRun, context.runtime);
    if (!taskRun.reporterEventsBuffered) {
        await completeWorkerPoolResourceMembers(context.runtime, context.resourceLifecycle, taskRun.members);
    }
    stopAfterSurvivingChildProcess(output, context);
}

function finishAfterHostRunnerErrors(
    taskRun: WorkerPoolTaskRun,
    lease: WorkerPoolUnitLease,
    context: TaskExecutionContext
): boolean {
    if (!stopAfterHostRunnerErrors(context)) {
        return false;
    }

    finishFailedLease(context.dispatcher, taskRun, lease);

    return true;
}

function recordCancelledTaskRun(taskRun: WorkerPoolTaskRun, context: TaskExecutionContext): void {
    if (taskRun.reporterEventsBuffered && taskRun.endedByParent.read()) {
        recordCancelledHedgedTaskRun(context.authorities, taskRun, context.runtime);
    }
}

function recordTaskRecovery(
    taskRun: WorkerPoolTaskRun,
    pending: readonly WorkerPoolLeaseMember[],
    runtime: WorkerPoolRunRuntime
): void {
    const cause = taskRun.interruptionCause.read();

    if (cause !== null) {
        recordPlacementRecoveryDecisions(taskRun, pending, runtime, cause);
    }
}

function recordFailedTaskRun(
    error: unknown,
    taskRun: WorkerPoolTaskRun,
    lease: WorkerPoolUnitLease,
    context: TaskExecutionContext
): void {
    if (finishAfterHostRunnerErrors(taskRun, lease, context)) {
        recordTaskRecovery(taskRun, [], context.runtime);
        return;
    }

    const pending = handleTaskFailure(error, taskRun, context);
    recordTaskRecovery(taskRun, pending, context.runtime);

    finishFailedLease(context.dispatcher, taskRun, lease);
    recordCancelledTaskRun(taskRun, context);

    for (const member of pending) {
        context.dispatcher.requeue({
            previousAttempt: member.attempt,
            traceUnit: member.traceUnit,
            unit: member.unit
        });
    }
}

async function executeTaskRun(
    taskRun: WorkerPoolTaskRun,
    lease: WorkerPoolUnitLease,
    context: TaskExecutionContext
): Promise<void> {
    context.runtime.activeTasks.add(taskRun);
    startTaskTimeout(taskRun, context.runtime);

    try {
        await recordCompletedTaskRun(taskRun, lease, context);
    } catch (error: unknown) {
        recordFailedTaskRun(error, taskRun, lease, context);
    } finally {
        clearTaskTimeout(taskRun, context.runtime.dependencies);
        context.runtime.activeTasks.delete(taskRun);
    }
}

async function runWorkerLoop(context: WorkerLoopContext): Promise<void> {
    while (!context.runtime.terminalFailure.read()) {
        const lease = context.dispatcher.pull(context.lane);

        if (lease === null && !context.dispatcher.blocked(context.lane)) {
            return;
        }

        if (lease === null) {
            await context.dispatcher.waitForChange();
        } else {
            const taskRun = createTaskRun(lease, context.runtime);
            await executeTaskRun(taskRun, lease, context);
            context.completedTaskRuns.push(taskRun);
        }
    }
}

async function createWorkerPoolExecutionContext(
    runtime: WorkerPoolRunRuntime,
    placementPlan: PlacementPlan,
    startedAtMilliseconds: number
): Promise<CreatedWorkerPoolExecutionContext> {
    const completedTaskRuns: WorkerPoolTaskRun[] = [];
    const resourceLifecycle = await acquireWorkerPoolResourceLifecycle(runtime, placementPlan);

    return {
        completedTaskRuns,
        context: {
            authorities: new Map(),
            completedTaskRuns,
            ...createTaskFailureContext(runtime, createWorkDispatcher(runtime, placementPlan)),
            placementPlan,
            resourceLifecycle,
            startedAtMilliseconds
        }
    };
}

async function runPlacementLanes(context: WorkerPoolExecutionContext): Promise<void> {
    await Promise.all(
        context.placementPlan.lanes.map(async function runLoop(lane) {
            await runWorkerLoop({ ...context, lane });
        })
    );
}

async function runActivePlacementLanes(context: WorkerPoolExecutionContext): Promise<void> {
    if (context.runtime.terminalFailure.read()) {
        return;
    }
    await withReplayCancellation(context, async function executeReplayLanes() {
        await runPlacementLanes(context);
    });
}
export async function executeWorkerPoolUnits(
    runtime: WorkerPoolRunRuntime,
    placementPlan: PlacementPlan,
    startedAtMilliseconds: number
): Promise<readonly WorkerPoolTaskRun[]> {
    const { completedTaskRuns, context } = await createWorkerPoolExecutionContext(
        runtime,
        placementPlan,
        startedAtMilliseconds
    );

    try {
        await runActivePlacementLanes(context);
    } finally {
        await disposeWorkerPoolResourceLifecycles(runtime, placementPlan, context.resourceLifecycle);
    }

    return completedTaskRuns;
}
