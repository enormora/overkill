import { workIdentityKey, type WorkId } from '../test-backbone/identity.ts';
import { permissionDeniedRunnerErrorFromThrown } from '../test-backbone/permission-denied-runner-error.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';
import { applyEvent } from './supervised-run-runtime.ts';
import {
    collectedCasesByKey,
    executionTimeLimit,
    type SupervisedCase,
    type ActiveSupervisedCase
} from './supervised-run-state.ts';
import { captureCrashEvidence } from './supervised-run-process-policy.ts';
import type { PlacementRecoveryDecision } from './placement-trace.ts';
import { reportsAttemptProgress, type WorkerPoolMessage, type WorkerPoolRunOutput } from './worker-pool-protocol.ts';
import {
    workerPoolPlacementTrace,
    type WorkerPoolRunRuntime,
    type WorkerPoolTaskRun
} from './worker-pool-runtime.ts';
import type {
    WorkerPoolLeaseMember,
    WorkerPoolUnitLease,
    WorkerPoolWorkDispatcher
} from './worker-pool-dispatch-state.ts';

type RunnerError = WorkerPoolRunOutput['results'][number]['result']['runnerErrors'][number];
type TestDebugArtifact = Extract<RuntimeReporterEvent, { readonly kind: 'debug-checkpoint'; }>['artifact'];
type RuntimeReporterEvent = Parameters<WorkerPoolRunRuntime['reporterDelivery']['reportEvent']>[0];
type PlacementAttemptInterruptionCause = NonNullable<
    ReturnType<WorkerPoolTaskRun['interruptionCause']['read']>
>;
type WorkerPoolPermissionFailureContext = {
    readonly dispatcher: WorkerPoolWorkDispatcher;
    readonly runtime: WorkerPoolRunRuntime;
    readonly stopActiveTasks: (excludedTask: WorkerPoolTaskRun | null) => void;
};

function memberUnits(taskRun: WorkerPoolTaskRun): readonly WorkerPoolTaskRun['unit'][] {
    return taskRun.members.map(function toUnit(member) {
        return member.unit;
    });
}

function taskRunKeepsLeaseReservation(taskRun: WorkerPoolTaskRun, lease: WorkerPoolUnitLease): boolean {
    return lease.kind === 'primary' && taskRun.startedCases.size > 0;
}

export function finishCompletedLease(dispatcher: WorkerPoolWorkDispatcher, lease: WorkerPoolUnitLease): void {
    dispatcher.finish(lease, {
        learnWarmth: lease.kind === 'primary',
        retainReservation: lease.kind === 'primary',
        workerCrashed: false
    });
}

export function finishFailedLease(
    dispatcher: WorkerPoolWorkDispatcher,
    taskRun: WorkerPoolTaskRun,
    lease: WorkerPoolUnitLease
): void {
    dispatcher.finish(lease, {
        learnWarmth: false,
        retainReservation: taskRunKeepsLeaseReservation(taskRun, lease),
        workerCrashed: true
    });
}

function casesByKey(
    taskRun: WorkerPoolTaskRun,
    runtime: WorkerPoolRunRuntime
): ReadonlyMap<string, SupervisedCase> {
    const collectedCases = collectedCasesByKey(runtime.collectedPlan);

    return new Map(
        memberUnits(taskRun).flatMap(function toUnitCases(unit) {
            return unit.work.map(function toCaseEntry(work) {
                const key = workIdentityKey(work);
                const collected = collectedCases.get(key);
                if (collected === undefined) {
                    throw new TypeError('Worker assignment does not belong to the frozen catalog.');
                }

                return [ key, {
                    capture: collected.capture,
                    id: work.case,
                    workId: work
                } ] as const;
            });
        })
    );
}

function singleActiveCase(taskRun: WorkerPoolTaskRun): ActiveSupervisedCase | null {
    const activeCases = Array.from(taskRun.state.activeCases.values());
    const [ activeCase ] = activeCases;

    return activeCase !== undefined && activeCases.length === 1 ? activeCase : null;
}

function attributedWork(activeCase: SupervisedCase | null): WorkId | null {
    return activeCase === null ? null : activeCase.workId;
}

function nonEmptyWork(work: readonly WorkId[]): readonly [WorkId, ...readonly WorkId[]] | null {
    const [ first, ...remaining ] = work;

    return first === undefined ? null : [ first, ...remaining ];
}

function abandonedWork(
    member: WorkerPoolTaskRun['members'][number],
    retryWork: readonly WorkId[] | null
): readonly [WorkId, ...readonly WorkId[]] | null {
    const retryKeys = new Set(retryWork?.map(workIdentityKey));

    return nonEmptyWork(member.unit.work.filter(function wasNotRetried(work) {
        return !retryKeys.has(workIdentityKey(work));
    }));
}

function abandonmentDecision(
    work: readonly [WorkId, ...readonly WorkId[]] | null
): PlacementRecoveryDecision {
    if (work === null) {
        throw new Error('Interrupted placement attempt has no recovery work.');
    }

    return { abandonedWork: work, kind: 'abandon' };
}

function recoveryDecision(
    member: WorkerPoolTaskRun['members'][number],
    pending: readonly WorkerPoolLeaseMember[]
): PlacementRecoveryDecision {
    const pendingMember = pending.find(function matchesAttempt(candidate) {
        return candidate.attempt === member.attempt;
    });
    const retryWork = pendingMember === undefined ? null : nonEmptyWork(pendingMember.unit.work);
    const abandoned = abandonedWork(member, retryWork);

    if (retryWork === null) {
        return abandonmentDecision(abandoned);
    }

    return abandoned === null
        ? { kind: 'retry', retryWork }
        : { abandonedWork: abandoned, kind: 'partial', retryWork };
}

export function recordPlacementRecoveryDecisions(
    taskRun: WorkerPoolTaskRun,
    pending: readonly WorkerPoolLeaseMember[],
    runtime: WorkerPoolRunRuntime,
    cause: PlacementAttemptInterruptionCause
): void {
    const interruptedMembers = taskRun.members.filter(function wasInterrupted(member) {
        return !taskRun.completedAttempts.has(member.attempt);
    });

    for (const member of interruptedMembers) {
        workerPoolPlacementTrace(runtime).decideRecovery(
            member.attempt,
            cause,
            recoveryDecision(member, pending)
        );
    }
}

function interruptTaskAttempts(
    taskRun: WorkerPoolTaskRun,
    runtime: WorkerPoolRunRuntime,
    cause: PlacementAttemptInterruptionCause
): void {
    const incompleteMembers = taskRun.members.filter(function isIncomplete(member) {
        return !taskRun.completedAttempts.has(member.attempt);
    });

    for (const member of incompleteMembers) {
        workerPoolPlacementTrace(runtime).interruptAttempt(member.attempt, cause);
    }
}

function recordPermissionFailure(
    runnerError: RunnerError,
    taskRun: WorkerPoolTaskRun,
    context: WorkerPoolPermissionFailureContext
): void {
    taskRun.interruptionCause.write('runtime-policy');
    interruptTaskAttempts(taskRun, context.runtime, 'runtime-policy');
    taskRun.endedByParent.write(true);
    taskRun.requeuePendingCases.write(false);
    taskRun.state.recordRunInterruption(runnerError);
    taskRun.state.recordTerminalActiveCases(
        'runtime-policy',
        Number(context.runtime.dependencies.wallClock.currentMonotonicMicroseconds)
    );
    context.runtime.terminalFailure.write(true);
    context.dispatcher.clear();
    context.stopActiveTasks(taskRun);
}

function activeAttempt(activeCase: ActiveSupervisedCase | null): RunnerError['attributedToAttempt'] {
    return activeCase === null ? null : activeCase.attempt;
}

export function recordTaskPermissionFailure(
    error: unknown,
    taskRun: WorkerPoolTaskRun,
    context: WorkerPoolPermissionFailureContext
): boolean {
    const activeCase = singleActiveCase(taskRun);
    const runnerError = permissionDeniedRunnerErrorFromThrown(error, {
        attributedTo: activeCase?.id ?? null,
        attributedToWork: attributedWork(activeCase),
        boundary: 'worker-pool-worker',
        diagnosticChannel: null,
        hook: null,
        phase: activeCase === null ? 'run' : 'body'
    });

    if (runnerError === null) {
        return false;
    }

    recordPermissionFailure({ ...runnerError, attributedToAttempt: activeAttempt(activeCase) }, taskRun, context);

    return true;
}

export async function recordReporterEventErrors(
    event: RuntimeReporterEvent,
    runtime: WorkerPoolRunRuntime
): Promise<void> {
    const errors = await runtime.reporterDelivery.reportEvent(event);

    if (errors.length > 0) {
        runtime.runState.recordRunnerErrors(errors);
    }
}

export function clearTaskTimeout(
    taskRun: WorkerPoolTaskRun,
    dependencies: RunOrchestratorDependencies
): void {
    const timeout = taskRun.timeout.read();

    if (timeout !== null) {
        dependencies.wallClock.clearTimeout(timeout);
        taskRun.timeout.write(null);
    }
}

function recordWorkerCrashTrace(taskRun: WorkerPoolTaskRun, runtime: WorkerPoolRunRuntime): void {
    workerPoolPlacementTrace(runtime).recordDecision({
        activeAttempt: taskRun.activeAttempt.read(),
        kind: 'worker-crashed',
        lane: taskRun.lane,
        workerId: taskRun.workerId.read()
    });
}

export function recordTaskCrash(
    taskRun: WorkerPoolTaskRun,
    runtime: WorkerPoolRunRuntime,
    cause: PlacementAttemptInterruptionCause,
    message: string
): void {
    if (taskRun.interruptionCause.read() !== null) {
        return;
    }
    taskRun.interruptionCause.write(cause);
    interruptTaskAttempts(taskRun, runtime, cause);
    recordWorkerCrashTrace(taskRun, runtime);
    taskRun.state.recordRunnerError(captureCrashEvidence(taskRun.state, message));
    taskRun.state.recordTerminalActiveCases(
        'crashed',
        Number(runtime.dependencies.wallClock.currentMonotonicMicroseconds)
    );
}

export function stopWorkerPoolTasks(
    runtime: WorkerPoolRunRuntime,
    excludedTask: WorkerPoolTaskRun | null,
    cause: PlacementAttemptInterruptionCause,
    message: string
): void {
    const stoppedTasks = Array.from(runtime.activeTasks).filter(function isIncludedTask(activeTask) {
        return activeTask !== excludedTask;
    });

    for (const activeTask of stoppedTasks) {
        activeTask.endedByParent.write(true);
        activeTask.requeuePendingCases.write(false);
        recordTaskCrash(activeTask, runtime, cause, message);
        clearTaskTimeout(activeTask, runtime.dependencies);
        activeTask.controller.abort();
    }
}

export function startTaskTimeout(taskRun: WorkerPoolTaskRun, runtime: WorkerPoolRunRuntime): void {
    clearTaskTimeout(taskRun, runtime.dependencies);

    const { remainingMilliseconds, timeout } = executionTimeLimit(
        taskRun.state.activeCases.values(),
        Number(runtime.dependencies.wallClock.currentMonotonicMicroseconds),
        runtime.resolvedRun.facts.execution.timeoutPolicy
    );

    taskRun.timeout.write(runtime.dependencies.wallClock.setTimeout(function abortTimedOutWorker() {
        taskRun.endedByParent.write(true);
        taskRun.requeuePendingCases.write(true);
        recordTaskCrash(taskRun, runtime, 'hard-timeout', `Worker-pool work unit exceeded ${timeout} timeout.`);
        taskRun.controller.abort();
    }, remainingMilliseconds));
}

function isTaskDebugArtifact(
    artifact: WorkerPoolRunOutput['results'][number]['result']['artifacts'][number]
): artifact is TestDebugArtifact {
    return artifact.id.subtype === 'debug' && artifact.payload.kind === 'debug';
}

function taskDebugArtifact(artifact: TestDebugArtifact, taskRun: WorkerPoolTaskRun): TestDebugArtifact {
    const work = {
        case: artifact.id.scope.case,
        familyVariant: artifact.id.familyVariant,
        runtimes: artifact.id.runtimes,
        workload: artifact.id.workload
    };
    const member = taskRun.members.find(function ownsWork(candidate) {
        return candidate.unit.work.some(function matches(entry) {
            return workIdentityKey(entry) === workIdentityKey(work);
        });
    });
    if (member === undefined) {
        return artifact;
    }
    const attemptPrefix = 'attempt-';
    return { ...artifact, id: { ...artifact.id, sequence: Number(member.attempt.slice(attemptPrefix.length)) } };
}

function completedTaskEvent(
    event: Extract<RuntimeReporterEvent, { readonly kind: 'test-end'; }>,
    taskRun: WorkerPoolTaskRun,
    runtime: WorkerPoolRunRuntime
): RuntimeReporterEvent {
    const work = event.workId;
    runtime.attachments?.settleAttempt(
        work,
        { index: event.attempt },
        event.verdict,
        taskRun
    );
    return {
        ...event,
        artifacts: [
            ...event.artifacts.map(function attributeDebug(artifact) {
                return isTaskDebugArtifact(artifact) ? taskDebugArtifact(artifact, taskRun) : artifact;
            }),
            ...runtime.attachments?.caseArtifacts(work, {
                index: event.attempt
            }, taskRun) ?? [],
            ...taskRun
                .state
                .caseArtifacts(work, {
                    index: event.attempt
                })
                .filter(function retainedEvidence(artifact) {
                    return artifact.payload.kind !== 'debug' || event.artifacts.every(function completedDebug(value) {
                        return value.payload.kind !== 'debug';
                    });
                })
        ]
    };
}

function eventWithTaskArtifacts(
    event: RuntimeReporterEvent,
    taskRun: WorkerPoolTaskRun,
    runtime: WorkerPoolRunRuntime
): RuntimeReporterEvent {
    if (event.kind === 'debug-checkpoint') {
        return { ...event, artifact: taskDebugArtifact(event.artifact, taskRun) };
    }
    return event.kind === 'test-end' ? completedTaskEvent(event, taskRun, runtime) : event;
}

function handleWorkerEvent(
    event: RuntimeReporterEvent,
    taskRun: WorkerPoolTaskRun,
    runtime: WorkerPoolRunRuntime
): void {
    taskRun.state.assertEvent(event, casesByKey(taskRun, runtime));
    if (event.kind === 'test-start') {
        taskRun.startedCases.add(workIdentityKey(event.workId));
    }

    const reportedEvent = eventWithTaskArtifacts(event, taskRun, runtime);

    applyEvent(
        reportedEvent,
        taskRun.state,
        casesByKey(taskRun, runtime),
        Number(runtime.dependencies.wallClock.currentMonotonicMicroseconds)
    );

    if (reportedEvent.kind === 'test-start' || reportedEvent.kind === 'test-end') {
        startTaskTimeout(taskRun, runtime);
    }

    if (taskRun.reporterEventsBuffered) {
        taskRun.bufferedReporterEvents.push(reportedEvent);
    } else {
        runtime.reporterEvents.add(recordReporterEventErrors(reportedEvent, runtime));
    }
}

function handleUnitStarted(
    message: Extract<WorkerPoolMessage, { readonly kind: 'attempt-started'; }>,
    taskRun: WorkerPoolTaskRun,
    runtime: WorkerPoolRunRuntime
): void {
    const member = taskRun.members.find(function assigned(entry) {
        return entry.attempt === message.attempt;
    });
    if (
        member === undefined || taskRun.activeAttempt.read() !== null || taskRun.completedAttempts.has(message.attempt)
    ) {
        throw new TypeError('Worker placement start is unknown, duplicate, or out of order.');
    }
    taskRun.activeAttempt.write(message.attempt);
    taskRun.workerId.write(message.workerId);
    workerPoolPlacementTrace(runtime).startAttempt(message.attempt, message.workerId);
}

function handleUnitCompleted(
    message: Extract<WorkerPoolMessage, { readonly kind: 'attempt-completed'; }>,
    taskRun: WorkerPoolTaskRun,
    runtime: WorkerPoolRunRuntime
): void {
    if (taskRun.activeAttempt.read() !== message.attempt || taskRun.completedAttempts.has(message.attempt)) {
        throw new TypeError('Worker placement completion is unknown, duplicate, or stale.');
    }
    workerPoolPlacementTrace(runtime).completeAttempt(message.attempt, message.durationMicroseconds);
    taskRun.completedAttempts.add(message.attempt);
    if (taskRun.activeAttempt.read() === message.attempt) {
        taskRun.activeAttempt.write(null);
    }
}

function handleTaskOutput(
    message: Extract<WorkerPoolMessage, { readonly kind: 'output'; }>,
    taskRun: WorkerPoolTaskRun,
    runtime: WorkerPoolRunRuntime
): void {
    if (taskRun.state.captureMode(runtime.resolvedRun.facts.execution.capture) === 'live') {
        runtime.dependencies.liveOutput[message.stream].write(message.chunk);

        return;
    }

    taskRun.state.recordCapturedOutput(message.stream, Buffer.from(message.chunk), message.capturedAtMicroseconds);
}

function handleTaskMessage(
    message: Exclude<WorkerPoolMessage, { readonly kind: 'prepare-resource-artifacts' | 'task-messages-completed'; }>,
    taskRun: WorkerPoolTaskRun,
    runtime: WorkerPoolRunRuntime
): void {
    if (message.kind === 'output') {
        handleTaskOutput(message, taskRun, runtime);
    } else if (message.kind === 'attempt-started') {
        handleUnitStarted(message, taskRun, runtime);
    } else if (message.kind === 'attempt-completed') {
        handleUnitCompleted(message, taskRun, runtime);
    } else if (message.kind === 'timing') {
        runtime.timing?.recordLocal(message.span);
    } else {
        handleWorkerEvent(message.event, taskRun, runtime);
    }
}

function arrivesTooLate(message: WorkerPoolMessage, taskRun: WorkerPoolTaskRun): boolean {
    const cause = taskRun.interruptionCause.read();
    return cause === 'hedge-cancelled' || cause !== null && reportsAttemptProgress(message);
}

export function handleWorkerMessage(
    message: WorkerPoolMessage,
    taskRun: WorkerPoolTaskRun,
    runtime: WorkerPoolRunRuntime
): void {
    if (
        !arrivesTooLate(message, taskRun) &&
        message.kind !== 'task-messages-completed' &&
        message.kind !== 'prepare-resource-artifacts'
    ) {
        handleTaskMessage(message, taskRun, runtime);
    }
}

type TaskAttempt = WorkerPoolTaskRun['members'][number]['attempt'];
function batchAttempts(taskRun: WorkerPoolTaskRun): readonly [TaskAttempt, ...TaskAttempt[]] {
    const [ first, ...rest ] = taskRun.members;

    return [
        first.attempt,
        ...rest.map(function toAttempt(member) {
            return member.attempt;
        })
    ];
}

export function recordBatchStarted(taskRun: WorkerPoolTaskRun, runtime: WorkerPoolRunRuntime): void {
    const envelopeId = taskRun.envelopeId.read();

    if (envelopeId !== null) {
        workerPoolPlacementTrace(runtime).recordDecision({
            attempts: batchAttempts(taskRun),
            envelopeId,
            kind: 'batch-started',
            lane: taskRun.lane
        });
    }
}

export function recordBatchCompleted(taskRun: WorkerPoolTaskRun, runtime: WorkerPoolRunRuntime): void {
    const envelopeId = taskRun.envelopeId.read();

    if (envelopeId !== null) {
        workerPoolPlacementTrace(runtime).recordDecision({
            attempts: batchAttempts(taskRun),
            envelopeId,
            kind: 'batch-completed',
            lane: taskRun.lane
        });
    }
}

export function validateTaskResults(
    output: WorkerPoolRunOutput,
    task: WorkerPoolTaskRun,
    runtime: WorkerPoolRunRuntime
): void {
    if (task.interruptionCause.read() === 'hedge-cancelled') {
        task.controller.signal.throwIfAborted();
    }
    task.state.assertResults(
        output.results.flatMap(function completed(entry) {
            return entry.result.perTest;
        }),
        casesByKey(task, runtime)
    );
    recordBatchCompleted(task, runtime);
}
