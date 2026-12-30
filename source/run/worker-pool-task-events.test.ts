import { type TestScope, suite, test } from '@overkill-dev/test';

import { debugArtifactFixture } from '../test-support/debug-artifact-fixture.ts';
import { createCollectedPlan, createTaskRun, fakeWorkerRuntime } from '../test-support/worker-pool-execution-state.ts';

import {
    isTestDebugArtifact,
    type RunnerError,
    type PerTestResult,
    type ReporterEvent,
    type TestDebugArtifact
} from '../packages/engine/engine.entry-point.ts';
import { createSupervisedRunState } from './supervised-run-state.ts';
import type { WorkerPoolWorkDispatcher } from './worker-pool-dispatch-state.ts';
import { handleWorkerMessage, recordTaskPermissionFailure, validateTaskResults } from './worker-pool-task-events.ts';
import type { WorkerPoolMessage } from './worker-pool-protocol.ts';
import type { WorkerPoolRunRuntime, WorkerPoolTaskRun } from './worker-pool-runtime.ts';

type PermissionFailureContext = {
    readonly dispatcher: WorkerPoolWorkDispatcher;
    readonly runtime: WorkerPoolRunRuntime;
    readonly stopActiveTasks: (excludedTask: WorkerPoolTaskRun | null) => void;
};
type RunLevelPermissionFailure = {
    readonly actions: readonly string[];
    readonly recorded: boolean;
    readonly runnerError: RunnerError | undefined;
    readonly terminalFailure: boolean;
};

const integrationPath = 'source/integration-tests/runtime/fixtures/passing.test.ts';
const testCaseMetadata = {
    annotations: {},
    controls: {},
    definitionLocations: [ { kind: 'unknown' as const } ]
} as const;

function firstCaseId(): PerTestResult['id'] {
    return {
        file: integrationPath,
        params: null,
        suite: [ 'integration' ],
        title: 'first'
    };
}

function passResult(): PerTestResult {
    const id = firstCaseId();

    return {
        property: null,
        benchmark: null,
        attempts: [ {
            property: null,
            benchmark: null,
            attempt: { index: 0 },
            durationMicroseconds: 0,
            outcome: { kind: 'pass' },
            verdict: 'pass'
        } ],
        retried: null,
        definitionLocations: [ { kind: 'unknown' as const } ],
        id,
        outcome: { kind: 'pass' },
        verdict: 'pass',
        durationMicroseconds: 0,
        workId: { familyVariant: null, case: id, runtimes: [], workload: null }
    };
}

function startEvent(): Extract<ReporterEvent, { readonly kind: 'test-start'; }> {
    return {
        attempt: 0,
        case: firstCaseId(),
        definitionLocations: [ { kind: 'unknown' } ],
        kind: 'test-start',
        suitePath: [ { definitionLocations: [ { kind: 'unknown' } ], title: 'integration' } ],
        workId: passResult().workId
    };
}

function endEvent(): Extract<ReporterEvent, { readonly kind: 'test-end'; }> {
    return {
        property: null,
        benchmark: null,
        completion: 'final',
        ...startEvent(),
        artifacts: [],
        kind: 'test-end',
        outcome: { kind: 'pass' },
        verdict: 'pass',
        durationMicroseconds: 0
    };
}

function eventMessage(event: ReporterEvent): WorkerPoolMessage {
    return { event, kind: 'event' };
}

function taskRunWithLane(runtime: WorkerPoolRunRuntime): WorkerPoolTaskRun {
    const taskRun = createTaskRun(createSupervisedRunState('first-failure-and-final'));
    const member = taskRun.members[0];
    const attempt = runtime.placementTrace.assignAttempt(member.traceUnit, member.unit.work, 'worker-1', {
        kind: 'initial'
    });

    return {
        ...taskRun,
        lane: 'worker-1',
        members: [ { ...member, attempt } ],
        reporterEventsBuffered: true
    };
}

function hedgedRuntime(): WorkerPoolRunRuntime {
    return fakeWorkerRuntime(createCollectedPlan());
}

function reporterError(): RunnerError {
    return {
        attributedToAttempt: null,
        attributedTo: null,
        cause: new Error('reporter failed'),
        diagnostics: [],
        message: 'Reporter failed.',
        subtype: 'reporter'
    };
}

function runtimeWithReporterEventErrors(): WorkerPoolRunRuntime {
    const runtime = hedgedRuntime();
    const pending: Promise<void>[] = [];

    return {
        ...runtime,
        reporterDelivery: {
            ...runtime.reporterDelivery,
            async reportEvent() {
                return [ reporterError() ];
            }
        },
        reporterEvents: {
            add(eventDelivery) {
                pending.push(eventDelivery);
            },
            async wait() {
                await Promise.all(pending);
            }
        }
    };
}

function accessDeniedError(): Error {
    return Object.assign(new Error('denied'), {
        code: 'ERR_ACCESS_DENIED',
        permission: 'FileSystemRead',
        resource: '/project/input.txt'
    });
}

function permissionFailureContext(
    runtime: WorkerPoolRunRuntime,
    recordAction: (action: string) => void
): PermissionFailureContext {
    return {
        dispatcher: {
            blocked() {
                return false;
            },
            clear() {
                recordAction('clear');
            },
            finish() {
                return undefined;
            },
            pull() {
                return null;
            },
            requeue() {
                return undefined;
            },
            async waitForChange() {
                return undefined;
            }
        },
        runtime,
        stopActiveTasks() {
            recordAction('stop');
        }
    };
}

function recordPermissionFailureForTask(taskRun: WorkerPoolTaskRun, runtime: WorkerPoolRunRuntime): boolean {
    return recordTaskPermissionFailure(
        accessDeniedError(),
        taskRun,
        permissionFailureContext(runtime, function ignoreAction() {
            return undefined;
        })
    );
}

function runLevelPermissionFailure(): RunLevelPermissionFailure {
    const runtime = hedgedRuntime();
    const taskRun = taskRunWithLane(runtime);
    const actions: string[] = [];
    const recordAction = function recordAction(action: string): void {
        actions.push(action);
    };
    const recorded = recordTaskPermissionFailure(
        accessDeniedError(),
        taskRun,
        permissionFailureContext(runtime, recordAction)
    );

    return {
        actions,
        recorded,
        runnerError: taskRun.state.runnerErrors()[0],
        terminalFailure: runtime.terminalFailure.read()
    };
}

async function reportedWorkerEventErrors(): Promise<WorkerPoolRunRuntime> {
    const runtime = runtimeWithReporterEventErrors();

    handleWorkerMessage(
        eventMessage({ kind: 'suite-start', suitePath: [] }),
        createTaskRun(createSupervisedRunState('first-failure-and-final')),
        runtime
    );
    await runtime.reporterEvents.wait();

    return runtime;
}

async function workerCheckpointCompletion(hasCompletedArtifact: boolean): Promise<{
    readonly completed: TestDebugArtifact;
    readonly retained: TestDebugArtifact | undefined;
    readonly end: Extract<ReporterEvent, { readonly kind: 'test-end'; }> | undefined;
}> {
    const runtime = hedgedRuntime();
    const taskRun = taskRunWithLane(runtime);
    const { artifact } = await debugArtifactFixture('first');
    const completed = { ...artifact, id: { ...artifact.id, scope: { ...artifact.id.scope, case: firstCaseId() } } };
    const checkpoint: TestDebugArtifact = {
        ...completed,
        source: 'boundary-captured',
        payload: { ...completed.payload, completeness: 'incomplete' }
    };
    handleWorkerMessage(eventMessage(startEvent()), taskRun, runtime);
    handleWorkerMessage(eventMessage({ kind: 'debug-checkpoint', artifact: checkpoint }), taskRun, runtime);
    const retained = taskRun.state.artifacts().find(isTestDebugArtifact);
    handleWorkerMessage(
        eventMessage({
            ...endEvent(),
            attempt: 0,
            artifacts: hasCompletedArtifact ? [ completed ] : []
        }),
        taskRun,
        runtime
    );
    return {
        completed,
        retained,
        end: Array.from(taskRun.bufferedReporterEvents).find(function (event) {
            return event.kind === 'test-end';
        })
    };
}

export const testNode = suite({
    ...testCaseMetadata,
    title: 'Worker pool task events',
    children: [
        test({
            ...testCaseMetadata,
            title: 'worker completion replaces its checkpoint and retains placement identity',
            async body(
                scope: TestScope
            ) {
                const { completed, retained, end } = await workerCheckpointCompletion(true);
                scope.require.defined(retained);
                scope.require.defined(end);
                scope.assert.equal(retained.payload.completeness, 'incomplete');
                scope.assert.equal(retained.id.sequence > 0, true);
                scope.assert.deepEqual(end.artifacts.filter(isTestDebugArtifact), [
                    { ...completed, id: { ...completed.id, sequence: retained.id.sequence } }
                ]);
                return scope.assert.collect();
            }
        }),
        test({
            ...testCaseMetadata,
            title: 'worker completion retains its checkpoint when native evidence is missing',
            async body(
                scope: TestScope
            ) {
                const { retained, end } = await workerCheckpointCompletion(false);
                scope.require.defined(retained);
                scope.require.defined(end);
                scope.assert.deepEqual(end.artifacts.filter(isTestDebugArtifact), [ retained ]);
                return scope.assert.collect();
            }
        }),
        test({
            ...testCaseMetadata,
            title: 'worker-pool task events buffer starts and completions',
            body(scope) {
                const runtime = hedgedRuntime();
                const taskRun = taskRunWithLane(runtime);

                handleWorkerMessage(eventMessage(startEvent()), taskRun, runtime);
                handleWorkerMessage(eventMessage(endEvent()), taskRun, runtime);

                scope.assert.equal(Array.from(taskRun.bufferedReporterEvents).length, 2);
                scope.assert.equal(taskRun.startedCases.size, 1);

                return scope.assert.collect();
            }
        }),
        test({
            ...testCaseMetadata,
            title: 'worker-pool task events record reporter delivery errors',
            async body(scope) {
                const runtime = await reportedWorkerEventErrors();

                scope.assert.equal(runtime.runState.runnerErrors()[0]?.message, 'Reporter failed.');

                return scope.assert.collect();
            }
        }),
        test({
            ...testCaseMetadata,
            title: 'worker-pool task events complete the active placement attempt',
            body(scope) {
                const runtime = hedgedRuntime();
                const taskRun = taskRunWithLane(runtime);
                const { attempt } = taskRun.members[0];

                handleWorkerMessage(
                    {
                        attempt,
                        kind: 'attempt-started',
                        workerId: '1:1'
                    },
                    taskRun,
                    runtime
                );
                handleWorkerMessage(
                    {
                        durationMicroseconds: 7,
                        attempt,
                        kind: 'attempt-completed'
                    },
                    taskRun,
                    runtime
                );

                scope.assert.equal(taskRun.activeAttempt.read(), null);

                return scope.assert.collect();
            }
        }),
        test({
            ...testCaseMetadata,
            title: 'keeps a cancelled hedge interrupted when its completion arrives late',
            body(scope) {
                const runtime = hedgedRuntime();
                const taskRun = taskRunWithLane(runtime);
                const { attempt } = taskRun.members[0];
                handleWorkerMessage({ attempt, kind: 'attempt-started', workerId: '1:1' }, taskRun, runtime);
                taskRun.interruptionCause.write('hedge-cancelled');
                runtime.placementTrace.interruptAttempt(attempt, 'hedge-cancelled');
                const interruptedTrace = runtime.placementTraceEntries.slice();

                handleWorkerMessage(
                    { attempt, durationMicroseconds: 7, kind: 'attempt-completed' },
                    taskRun,
                    runtime
                );

                scope.assert.deepEqual(runtime.placementTraceEntries, interruptedTrace);
                return scope.assert.collect();
            }
        }),
        test({
            ...testCaseMetadata,
            title: 'rejects output received from a cancelled hedge',
            body(scope) {
                const runtime = hedgedRuntime();
                const taskRun = taskRunWithLane(runtime);
                const cancellation = new Error('Hedge was cancelled.');
                taskRun.interruptionCause.write('hedge-cancelled');
                taskRun.controller.abort(cancellation);

                scope.assert.throws(function validateCancelledOutput() {
                    validateTaskResults({ results: [] }, taskRun, runtime);
                }, { message: cancellation.message });
                return scope.assert.collect();
            }
        }),
        test({
            ...testCaseMetadata,
            title: 'worker-pool task events ignore ordinary task errors for permission handling',
            body(scope) {
                const runtime = hedgedRuntime();
                const taskRun = taskRunWithLane(runtime);
                const actions: string[] = [];

                const recorded = recordTaskPermissionFailure(
                    new Error('ordinary failure'),
                    taskRun,
                    permissionFailureContext(runtime, function recordAction(action) {
                        actions.push(action);
                    })
                );

                scope.assert.equal(recorded, false);
                scope.assert.deepEqual(taskRun.state.runnerErrors(), []);
                scope.assert.deepEqual(actions, []);

                return scope.assert.collect();
            }
        }),
        test({
            ...testCaseMetadata,
            title: 'worker-pool task events record run-level permission task failures',
            body(scope) {
                const failure = runLevelPermissionFailure();

                scope.assert.equal(failure.recorded, true);
                scope.assert.equal(failure.runnerError?.attributedTo, null);
                scope.assert.equal(failure.runnerError?.subtype, 'permission');
                scope.assert.equal(failure.terminalFailure, true);
                scope.assert.deepEqual(failure.actions, [ 'clear', 'stop' ]);

                return scope.assert.collect();
            }
        }),
        test({
            ...testCaseMetadata,
            title: 'worker-pool task events attribute permission task failures to the active case',
            body(
                scope: TestScope
            ) {
                const runtime = hedgedRuntime();
                const taskRun = taskRunWithLane(runtime);
                const activeCase = firstCaseId();

                taskRun.state.addActiveCase(
                    'active',
                    {
                        capture: null,
                        id: activeCase,
                        workId: { familyVariant: null, case: activeCase, runtimes: [], workload: null }
                    },
                    0,
                    { index: 0 }
                );
                scope.assert.equal(recordPermissionFailureForTask(taskRun, runtime), true);
                const attributedWork = taskRun.state.runnerErrors()[0]?.attributedToWork;
                scope.require.defined(attributedWork);
                scope.assert.deepEqual(attributedWork, passResult().workId);
                scope.assert.equal(taskRun.state.runnerErrors()[0]?.attributedTo, activeCase);

                return scope.assert.collect();
            }
        })
    ]
});
