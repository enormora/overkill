import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { suite, test } from '@overkill-dev/test';
import {
    mixedLifecycleResolvedRun,
    fakeDependencies,
    type WorkerLifecycle
} from '../test-support/worker-pool-lifecycle-routing-fixture.ts';
import type { CreatedWorkerPool, WorkerPoolCreationOptions } from './run-orchestrator-dependencies.ts';
import { createSupervisedRunState } from './supervised-run-state.ts';
import { createWorkerPoolRuntime, type WorkerPoolRunRuntime } from './worker-pool-runtime.ts';

function lifecycleTask(workerLifecycle: WorkerLifecycle, lane: string): unknown {
    return {
        command: { workerLifecycle },
        kind: 'run',
        lane
    };
}

function invalidWorkerPoolTask(): unknown {
    return {
        command: { workerLifecycle: 'reuse' },
        kind: 'invalid'
    };
}

function runOptions(): Parameters<CreatedWorkerPool['run']>[1] {
    const controller = new AbortController();

    return {
        name: 'runTask',
        signal: controller.signal,
        transferList: []
    };
}

const assertRoutedPoolErrors = defineCompositeAssertion({
    name: 'routed pool errors',
    async assert(check, runtime: WorkerPoolRunRuntime) {
        return check.group([
            await check.rejects(async function runInvalidTask() {
                await runtime.pool.run(invalidWorkerPoolTask(), runOptions());
            }, { message: 'Worker-pool received an invalid task.' }),
            await check.rejects(async function runUnknownLane() {
                await runtime.pool.run({
                    command: { workerLifecycle: 'unknown' },
                    kind: 'run',
                    lane: 'unknown'
                }, runOptions());
            }, { message: 'Worker-pool task has no "unknown" route.' }),
            await check.rejects(async function collectUnknownLifecycle() {
                await runtime.pool.run({
                    command: { workerLifecycle: 'unknown' },
                    kind: 'collect'
                }, runOptions());
            }, { message: 'Worker-pool task has no "unknown" route.' })
        ]);
    }
});

const assertRoutedLifecycleRuns = defineCompositeAssertion({
    name: 'routed lifecycle runs',
    async assert(
        check,
        runtime: WorkerPoolRunRuntime,
        routedLifecycles: readonly WorkerLifecycle[],
        routedHostOutputSinks: readonly WorkerLifecycle[]
    ) {
        const checks = [
            check.equal(runtime.pool.options.maxThreads, 2),
            check.equal(await runtime.pool.run(lifecycleTask('reuse', 'worker-1'), runOptions()), 'reuse'),
            check.equal(
                await runtime.pool.run(lifecycleTask('fresh-worker-per-unit', 'worker-2'), runOptions()),
                'fresh-worker-per-unit'
            ),
            check.equal(
                await runtime.pool.run({ kind: 'collect', command: { workerLifecycle: 'reuse' } }, runOptions()),
                'reuse'
            ),
            check.equal(
                await runtime.pool.run(
                    { kind: 'collect', command: { workerLifecycle: 'fresh-worker-per-unit' } },
                    runOptions()
                ),
                'fresh-worker-per-unit'
            )
        ] as const;
        const initialChecks = check.group(checks);
        runtime.pool.setHostOutputSink?.(null);
        return check.group([
            initialChecks,
            check.deepEqual(routedLifecycles, [ 'reuse', 'fresh-worker-per-unit', 'reuse', 'fresh-worker-per-unit' ]),
            check.deepEqual(routedHostOutputSinks, [
                'reuse',
                'fresh-worker-per-unit',
                'reuse',
                'fresh-worker-per-unit'
            ])
        ]);
    }
});

type ObservedWorkerPools = {
    readonly createdPools: readonly WorkerPoolCreationOptions[];
    readonly destroyedPools: readonly string[];
    readonly routedLifecycles: readonly WorkerLifecycle[];
    readonly routedHostOutputSinks: readonly WorkerLifecycle[];
    readonly dependencies: WorkerPoolRunRuntime['dependencies'];
    readonly recordCollectionPoolDestruction: () => void;
};

function observeWorkerPools(): ObservedWorkerPools {
    const createdPools: WorkerPoolCreationOptions[] = [];
    const destroyedPools: string[] = [];
    const routedLifecycles: WorkerLifecycle[] = [];
    const routedHostOutputSinks: WorkerLifecycle[] = [];
    return {
        createdPools,
        destroyedPools,
        routedLifecycles,
        routedHostOutputSinks,
        dependencies: fakeDependencies(createdPools, routedLifecycles, routedHostOutputSinks),
        recordCollectionPoolDestruction() {
            destroyedPools.push('collection host');
        }
    };
}

export const testNode = suite('Worker pool lifecycle routing', [
    test('worker-pool runtime splits and routes mixed lifecycle pools', async function (scope) {
        const calls = observeWorkerPools();
        const runtime = await createWorkerPoolRuntime({
            attachments: null,
            collectionRunnerErrors: [],
            createdPool: null,
            dependencies: calls.dependencies,
            async finalizeResult(completion) {
                return completion.result;
            },
            resolvedRun: mixedLifecycleResolvedRun(),
            runState: createSupervisedRunState('first-failure-and-final')
        });

        await scope.assert(assertRoutedLifecycleRuns, runtime, calls.routedLifecycles, calls.routedHostOutputSinks);
        scope.assert.deepEqual(calls.createdPools, [
            {
                cwd: process.cwd(),
                hostProcess: { kind: 'direct' },
                testFamily: 'integration',
                workerCount: 1,
                workerLifecycle: 'reuse'
            },
            {
                cwd: process.cwd(),
                hostProcess: { kind: 'direct' },
                testFamily: 'integration',
                workerCount: 1,
                workerLifecycle: 'fresh-worker-per-unit'
            }
        ]);
        await scope.assert(assertRoutedPoolErrors, runtime);

        await runtime.pool.destroy();

        return scope.assert.collect();
    }),
    test('reuses the collection host for a lane with the same worker lifecycle', async function (scope) {
        const calls = observeWorkerPools();
        const collectionPool: CreatedWorkerPool = {
            options: { isolateWorkers: false, maxThreads: 1 },
            async run() {
                return 'collection host';
            },
            async destroy() {
                calls.recordCollectionPoolDestruction();
            }
        };
        const runtime = await createWorkerPoolRuntime({
            attachments: null,
            collectionRunnerErrors: [],
            createdPool: collectionPool,
            dependencies: calls.dependencies,
            async finalizeResult(completion) {
                return completion.result;
            },
            resolvedRun: mixedLifecycleResolvedRun(),
            runState: createSupervisedRunState('first-failure-and-final')
        });
        scope.assert.equal(await runtime.pool.run(lifecycleTask('reuse', 'worker-1'), runOptions()), 'collection host');
        scope.assert.equal(
            await runtime.pool.run(lifecycleTask('fresh-worker-per-unit', 'worker-2'), runOptions()),
            'fresh-worker-per-unit'
        );
        scope.assert.deepEqual(
            {
                maxThreads: runtime.pool.options.maxThreads,
                created: calls.createdPools.map(function lifecycle(pool) {
                    return pool.workerLifecycle;
                })
            },
            { maxThreads: 2, created: [ 'fresh-worker-per-unit' ] }
        );
        await runtime.pool.destroy();
        scope.assert.deepEqual(calls.destroyedPools, []);
        return scope.assert.collect();
    })
]);
