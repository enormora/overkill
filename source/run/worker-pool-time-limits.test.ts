import { createDeterministicClock, type DeterministicClock } from '@enormora/clock';
import { suite, test } from '@overkill-dev/test';

import type { ReporterEvent } from '../packages/engine/engine.entry-point.ts';
import {
    createCollectedPlan,
    createTaskRun,
    fakeWorkerRuntime,
    placementPlan
} from '../test-support/worker-pool-execution-state.ts';
import { workerResourceOwner } from '../test-support/worker-resource-owner.ts';
import { createSupervisedRunState } from './supervised-run-state.ts';
import { executeWorkerPoolUnits } from './worker-pool-execution.ts';
import {
    acquireWorkerPoolResourceLifecycle,
    disposeWorkerPoolResourceLifecycles,
    type WorkerPoolResourceLifecycle
} from './worker-pool-resource-lifecycle-execution.ts';
import type { WorkerPoolRunRuntime, WorkerPoolTaskRun } from './worker-pool-runtime.ts';
import { handleWorkerMessage } from './worker-pool-task-events.ts';

const collectionMilliseconds = 3000;
const hardMilliseconds = 1000;

type StalledPool = {
    readonly limits: () => readonly number[];
    readonly runtime: WorkerPoolRunRuntime;
};

type TimedOutTask = {
    readonly runtime: WorkerPoolRunRuntime;
    readonly taskRun: WorkerPoolTaskRun;
};

function runtimeWithClock(wallClock: DeterministicClock): WorkerPoolRunRuntime {
    const runtime = fakeWorkerRuntime(createCollectedPlan());
    const { execution } = runtime.resolvedRun.facts;

    return {
        ...runtime,
        dependencies: { ...runtime.dependencies, wallClock },
        resolvedRun: {
            ...runtime.resolvedRun,
            facts: {
                ...runtime.resolvedRun.facts,
                execution: {
                    ...execution,
                    timeoutPolicy: { collectionMilliseconds, hardMilliseconds, softMilliseconds: 500 }
                }
            }
        }
    };
}

function advanceUntilAborted(wallClock: DeterministicClock, signal: AbortSignal): number {
    const longestLimit = collectionMilliseconds + hardMilliseconds;
    let elapsed = 0;

    while (!signal.aborted && elapsed <= longestLimit) {
        wallClock.advanceByMilliseconds(1);
        elapsed += 1;
    }

    return elapsed;
}

function stalledPool(): StalledPool {
    const wallClock = createDeterministicClock({ initialUnixEpochMicroseconds: 0n });
    const runtime = runtimeWithClock(wallClock);
    const limits: number[] = [];

    return {
        limits() {
            return limits;
        },
        runtime: {
            ...runtime,
            pool: {
                ...runtime.pool,
                async run(_task, options) {
                    limits.push(advanceUntilAborted(wallClock, options.signal));
                    throw new Error('The task has been aborted');
                }
            }
        }
    };
}

function errorMessages(runtime: WorkerPoolRunRuntime): readonly string[] {
    return runtime.runState.runnerErrors().map(function toMessage(error) {
        return error.message;
    });
}

function errorReasons(runtime: WorkerPoolRunRuntime): readonly string[] {
    return runtime.runState.runnerErrors().flatMap(function toReasons(error) {
        return error.diagnostics.map(function toValue(diagnostic) {
            return diagnostic.value;
        });
    });
}

function assignedTaskRun(runtime: WorkerPoolRunRuntime): WorkerPoolTaskRun {
    const taskRun = createTaskRun(createSupervisedRunState('first-failure-and-final'));
    const [ member ] = taskRun.members;
    const attempt = runtime.placementTrace.assignAttempt(member.traceUnit, member.unit.work, 'worker-1', {
        kind: 'initial'
    });

    return { ...taskRun, members: [ { ...member, attempt } ] };
}

function startEvent(taskRun: WorkerPoolTaskRun): Extract<ReporterEvent, { readonly kind: 'test-start'; }> {
    const [ work ] = taskRun.unit.work;

    return {
        attempt: 0,
        case: work.case,
        definitionLocations: [ { kind: 'unknown' } ],
        kind: 'test-start',
        suitePath: [],
        workId: work
    };
}

function startFirstCase(taskRun: WorkerPoolTaskRun, runtime: WorkerPoolRunRuntime): void {
    handleWorkerMessage({ event: startEvent(taskRun), kind: 'event' }, taskRun, runtime);
}

function completeFirstCase(taskRun: WorkerPoolTaskRun, runtime: WorkerPoolRunRuntime): void {
    handleWorkerMessage(
        {
            event: {
                ...startEvent(taskRun),
                artifacts: [],
                benchmark: null,
                completion: 'final',
                durationMicroseconds: 0,
                kind: 'test-end',
                outcome: { kind: 'pass' },
                property: null,
                verdict: 'pass'
            },
            kind: 'event'
        },
        taskRun,
        runtime
    );
}

function timedOutTask(): TimedOutTask {
    const wallClock = createDeterministicClock({ initialUnixEpochMicroseconds: 0n });
    const runtime = runtimeWithClock(wallClock);
    const taskRun = assignedTaskRun(runtime);
    const [ { attempt } ] = taskRun.members;

    handleWorkerMessage({ attempt, kind: 'attempt-started', workerId: '1:1' }, taskRun, runtime);
    startFirstCase(taskRun, runtime);
    advanceUntilAborted(wallClock, taskRun.controller.signal);

    return { runtime, taskRun };
}

function lifecycleOwnedBy(ownerLane: string): WorkerPoolResourceLifecycle {
    return {
        completedWork: new Set(),
        ownerBoundaryKeysByWork: new Map(),
        ownerLane,
        projectionBoundaryKeysByWork: new Map(),
        projectedResources: { resources: [] },
        resourceOwner: true,
        runWork: []
    };
}

export const testNode = suite('Worker pool time limits', [
    test('limits loading a work unit to the collection timeout', async function (scope) {
        const { limits, runtime } = stalledPool();

        const [ firstRun ] = await executeWorkerPoolUnits(runtime, placementPlan(), 0);

        scope.assert.deepEqual(limits(), [ collectionMilliseconds, collectionMilliseconds, collectionMilliseconds ]);
        scope.assert.equal(
            firstRun?.state.runnerErrors()[0]?.message,
            'Worker-pool work unit exceeded collection timeout.'
        );

        return scope.assert.collect();
    }),
    test('limits an active case to the hard timeout', function (scope) {
        const wallClock = createDeterministicClock({ initialUnixEpochMicroseconds: 0n });
        const runtime = runtimeWithClock(wallClock);
        const taskRun = assignedTaskRun(runtime);

        startFirstCase(taskRun, runtime);

        scope.assert.equal(advanceUntilAborted(wallClock, taskRun.controller.signal), hardMilliseconds);
        scope.assert.equal(
            taskRun.state.runnerErrors()[0]?.message,
            'Worker-pool work unit exceeded hard timeout.'
        );

        return scope.assert.collect();
    }),
    test('keeps the crash when the worker reports its own result after the hard timeout', function (scope) {
        const { runtime, taskRun } = timedOutTask();
        const [ { attempt } ] = taskRun.members;

        completeFirstCase(taskRun, runtime);
        handleWorkerMessage({ attempt, durationMicroseconds: 0, kind: 'attempt-completed' }, taskRun, runtime);

        scope.assert.deepEqual(
            taskRun.state.perTestResults().map(function toVerdict(result) {
                return result.verdict;
            }),
            [ 'crashed' ]
        );

        return scope.assert.collect();
    }),
    test('keeps worker output that arrives after the hard timeout', function (scope) {
        const { runtime, taskRun } = timedOutTask();
        const artifactsBeforeOutput = taskRun.state.artifacts().length;

        handleWorkerMessage(
            { capturedAtMicroseconds: 0, chunk: Buffer.from('late'), kind: 'output', stream: 'stderr' },
            taskRun,
            runtime
        );

        scope.assert.equal(taskRun.state.artifacts().length, artifactsBeforeOutput + 1);

        return scope.assert.collect();
    }),
    test('limits the time after the last case to the collection timeout', function (scope) {
        const wallClock = createDeterministicClock({ initialUnixEpochMicroseconds: 0n });
        const runtime = runtimeWithClock(wallClock);
        const taskRun = assignedTaskRun(runtime);

        startFirstCase(taskRun, runtime);
        completeFirstCase(taskRun, runtime);

        scope.assert.equal(advanceUntilAborted(wallClock, taskRun.controller.signal), collectionMilliseconds);

        return scope.assert.collect();
    }),
    test('limits run resource acquisition to loading plus the hard timeout', async function (scope) {
        const { limits, runtime } = stalledPool();
        const { plan } = await workerResourceOwner(null);

        await acquireWorkerPoolResourceLifecycle(runtime, plan);

        scope.assert.deepEqual(limits(), [ collectionMilliseconds + hardMilliseconds ]);
        scope.assert.deepEqual(errorMessages(runtime), [ 'Worker-pool run resource acquisition failed.' ]);
        scope.assert.equal(runtime.terminalFailure.read(), true);

        return scope.assert.collect();
    }),
    test('limits run resource disposal to the collection timeout', async function (scope) {
        const { limits, runtime } = stalledPool();

        await disposeWorkerPoolResourceLifecycles(runtime, placementPlan(), lifecycleOwnedBy('run-resource-owner'));

        scope.assert.deepEqual(limits(), [ collectionMilliseconds ]);
        scope.assert.deepEqual(errorMessages(runtime), [ 'Worker-pool run resource disposal failed.' ]);
        scope.assert.deepEqual(errorReasons(runtime), [
            'Worker-pool task "dispose-run-resources" exceeded 3000 ms.'
        ]);

        return scope.assert.collect();
    })
]);
