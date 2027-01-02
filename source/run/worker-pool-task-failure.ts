import { leavesChildProcessRunning } from '../engine/child-process-leak.ts';
import { createStoredRunValue, isLateAssertionDiagnostic, type StoredRunValue } from './supervised-run-state.ts';
import type { WorkerPoolLeaseMember, WorkerPoolWorkDispatcher } from './worker-pool-dispatch-state.ts';
import type { WorkerPoolRunOutput } from './worker-pool-protocol.ts';
import { workerPoolWorkHasStarted } from './worker-pool-resource-lifecycle-execution.ts';
import type { WorkerPoolRunRuntime, WorkerPoolTaskRun } from './worker-pool-runtime.ts';
import {
    recordReporterEventErrors,
    recordTaskCrash,
    recordTaskPermissionFailure,
    stopWorkerPoolTasks
} from './worker-pool-task-events.ts';

export type TaskFailureContext = {
    readonly crashCount: StoredRunValue<number>;
    readonly dispatcher: WorkerPoolWorkDispatcher;
    readonly runtime: WorkerPoolRunRuntime;
};

export function createTaskFailureContext(
    runtime: WorkerPoolRunRuntime,
    dispatcher: WorkerPoolWorkDispatcher
): TaskFailureContext {
    return { crashCount: createStoredRunValue(0), dispatcher, runtime };
}

type HostRunnerErrors = ReturnType<NonNullable<WorkerPoolRunRuntime['pool']['takeHostRunnerErrors']>>;

const maximumCrashCount = 3;
const runtimePolicyStopMessage = 'Worker-pool execution stopped by runtime policy.';

function pendingMember(member: WorkerPoolLeaseMember, taskRun: WorkerPoolTaskRun): WorkerPoolLeaseMember | null {
    const work = member.unit.work.filter(function caseHasNotStarted(item) {
        return !workerPoolWorkHasStarted(taskRun.startedCases, item);
    });
    const firstWork = work[0];

    return firstWork === undefined
        ? null
        : {
            attempt: member.attempt,
            traceUnit: member.traceUnit,
            unit: {
                ...member.unit,
                work: [ firstWork, ...work.slice(1) ]
            }
        };
}

function pendingMembers(taskRun: WorkerPoolTaskRun): readonly WorkerPoolLeaseMember[] {
    return taskRun.members.flatMap(function toPendingMember(member) {
        const pending = pendingMember(member, taskRun);

        return pending === null ? [] : [ pending ];
    });
}

function recordRunCrash(runtime: WorkerPoolRunRuntime, message: string, cause: unknown): void {
    runtime.runState.recordRunInterruption({
        attributedToAttempt: null,
        attributedTo: null,
        attributedToWork: null,
        cause,
        diagnostics: [],
        message,
        subtype: 'crash'
    });
}

function stopAfterCrashLimit(
    runtime: WorkerPoolRunRuntime,
    dispatcher: WorkerPoolWorkDispatcher,
    crashCount: number
): void {
    runtime.terminalFailure.write(true);
    recordRunCrash(runtime, 'Worker-pool stopped after 3 worker crashes.', { crashCount });
    dispatcher.clear();
    stopWorkerPoolTasks(runtime, null, 'run-stopped', 'Worker-pool execution stopped.');
}

function recordWorkerCrash(
    runtime: WorkerPoolRunRuntime,
    crashCount: StoredRunValue<number>,
    dispatcher: WorkerPoolWorkDispatcher
): boolean {
    const nextCrashCount = crashCount.read() + 1;
    crashCount.write(nextCrashCount);

    if (nextCrashCount >= maximumCrashCount) {
        stopAfterCrashLimit(runtime, dispatcher, nextCrashCount);
        return true;
    }

    return false;
}

function handleHostRunnerErrors(
    hostRunnerErrors: HostRunnerErrors,
    context: TaskFailureContext
): boolean {
    const fatalErrors = hostRunnerErrors.filter(function recordLateDiagnostic(error) {
        if (!isLateAssertionDiagnostic(error)) {
            return true;
        }
        context.runtime.runState.recordRunnerError(error);
        context.runtime.reporterEvents.add(recordReporterEventErrors({ error, kind: 'runner-error' }, context.runtime));
        return false;
    });
    if (fatalErrors.length === 0) {
        return false;
    }

    context.runtime.terminalFailure.write(true);
    fatalErrors.forEach(context.runtime.runState.recordRunInterruption);
    context.dispatcher.clear();
    stopWorkerPoolTasks(context.runtime, null, 'host-failure', 'Worker-pool host failed.');

    return true;
}

export function stopAfterHostRunnerErrors(context: TaskFailureContext): boolean {
    return handleHostRunnerErrors(context.runtime.pool.takeHostRunnerErrors?.() ?? [], context);
}

export function stopAfterSurvivingChildProcess(output: WorkerPoolRunOutput, context: TaskFailureContext): void {
    const surviving = output
        .results
        .flatMap(function toRunnerErrors({ result }) {
            return result.runnerErrors;
        })
        .filter(leavesChildProcessRunning);
    handleHostRunnerErrors(surviving, context);
}

function handleParentEndedFailure(
    taskRun: WorkerPoolTaskRun,
    context: TaskFailureContext
): readonly WorkerPoolLeaseMember[] {
    if (!taskRun.requeuePendingCases.read()) {
        return [];
    }

    return recordWorkerCrash(context.runtime, context.crashCount, context.dispatcher) ? [] : pendingMembers(taskRun);
}

export function handleTaskFailure(
    error: unknown,
    taskRun: WorkerPoolTaskRun,
    context: TaskFailureContext
): readonly WorkerPoolLeaseMember[] {
    if (context.runtime.terminalFailure.read()) {
        return [];
    }

    if (taskRun.endedByParent.read()) {
        return handleParentEndedFailure(taskRun, context);
    }

    if (
        recordTaskPermissionFailure(error, taskRun, {
            dispatcher: context.dispatcher,
            runtime: context.runtime,
            stopActiveTasks(excludedTask) {
                stopWorkerPoolTasks(context.runtime, excludedTask, 'runtime-policy', runtimePolicyStopMessage);
            }
        })
    ) {
        return [];
    }

    recordTaskCrash(taskRun, context.runtime, 'worker-crash', error instanceof Error ? error.message : String(error));

    return recordWorkerCrash(context.runtime, context.crashCount, context.dispatcher) ? [] : pendingMembers(taskRun);
}
