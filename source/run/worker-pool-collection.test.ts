import { suite, test } from '@overkill-dev/test';

import { createDeterministicClock } from '@enormora/clock';

import { defaultFailureArtifactPolicy } from '../packages/engine/engine.entry-point.ts';
import { RunCollectionError } from './run-errors.ts';
import type { RunnerError } from './run-engine-primitives.ts';
import type {
    CreatedWorkerPool,
    RunOrchestratorDependencies,
    WorkerPoolCreationOptions,
    WorkerPoolHostOutputSink
} from './run-orchestrator-dependencies.ts';
import { createSupervisedRunState } from './supervised-run-state.ts';
import { createRunTimingMeasurement, type RunTimingMeasurement } from './run-timing-collection.ts';
import type { WorkerPoolCollection, WorkerPoolCommand } from './worker-pool-protocol.ts';
import { collectInWorkerPool } from './worker-pool-collection.ts';

type WorkerPoolFactory = RunOrchestratorDependencies['createWorkerPool'];
type TimeoutCallback = () => void;

type TestPoolOptions = {
    readonly destroy: () => Promise<void>;
    readonly run: (
        task: Parameters<CreatedWorkerPool['run']>[0],
        options: Parameters<CreatedWorkerPool['run']>[1],
        readHostOutputSink: () => WorkerPoolHostOutputSink | null
    ) => Promise<unknown>;
};

type InvalidOwnedPoolResult = {
    readonly destroyed: boolean;
    readonly options: WorkerPoolCreationOptions | null;
    readonly thrownError: unknown;
};

function workerPoolCommand(): WorkerPoolCommand {
    return {
        implementations: null,
        implementationContext: { projectRoot: '/project' },

        family: null,
        debug: { mode: 'off', selectors: [] },
        failureArtifacts: defaultFailureArtifactPolicy,
        capture: 'buffered',
        replay: null,
        snapshots: null,
        seed: '0',
        benchmarkNormalization: null,
        benchmarkGarbageCollection: null,
        propertyPolicy: null,
        attachmentEndpoint: null,
        retryPolicy: null,
        collectionTimeoutMilliseconds: 100,
        cwd: '/project',
        definitionLocationCapture: 'disabled',
        engine: { kind: 'default' },
        hardTimeoutMilliseconds: 1000,
        maxConcurrency: 5,
        hostProcess: { kind: 'direct' },
        paths: [],
        processBudgets: {
            activeResourceCount: null,
            javaScriptEngineHeapBytes: null,
            residentSetBytes: null,
            residentSetGrowthBytesPerSecond: null
        },
        processUsageSamplingIntervalMilliseconds: 1,
        root: { annotations: {}, controls: {}, title: '/project' },
        scheduling: 'serial',
        testFamily: 'microtest',
        timeoutMilliseconds: 1000,
        workerLifecycle: 'fresh-worker-per-unit'
    };
}

function collectedPlan(): WorkerPoolCollection['collectedPlan'] {
    return {
        implementations: null,

        family: null,
        defined: 0,
        discoveredFiles: [],
        files: [],
        orphans: [],
        root: {
            annotations: { ownership: [], tags: [] },
            controls: { capture: null, duplicateExecution: null, timeoutMilliseconds: null },
            title: 'worker pool collection'
        }
    };
}

async function collection(): Promise<WorkerPoolCollection> {
    return {
        collectedPlan: collectedPlan(),
        runnerErrors: []
    };
}

function createTestPool(options: TestPoolOptions): CreatedWorkerPool {
    let hostOutputSink: WorkerPoolHostOutputSink | null = null;

    return {
        async destroy() {
            await options.destroy();
        },
        options: {
            isolateWorkers: true,
            maxThreads: 1
        },
        async run(task, runOptions) {
            return await options.run(task, runOptions, function readHostOutputSink() {
                return hostOutputSink;
            });
        },
        setHostOutputSink(sink) {
            hostOutputSink = sink;
        }
    };
}

function createDependencies(createWorkerPool: WorkerPoolFactory): RunOrchestratorDependencies {
    return {
        createWorkerPool,
        wallClock: {
            clearTimeout() {
                return undefined;
            },
            currentUnixEpochMilliseconds: 0,
            currentMonotonicMicroseconds: 0,
            setTimeout() {
                return 1;
            }
        }
    } as unknown as RunOrchestratorDependencies;
}

function createTimeoutDependencies(
    createWorkerPool: WorkerPoolFactory,
    writeTimeoutCallback: (callback: TimeoutCallback) => void
): RunOrchestratorDependencies {
    return {
        createWorkerPool,
        wallClock: {
            clearTimeout() {
                return undefined;
            },
            currentUnixEpochMilliseconds: 0,
            currentMonotonicMicroseconds: 0,
            setTimeout(callback: TimeoutCallback) {
                writeTimeoutCallback(callback);

                return 1;
            }
        }
    } as unknown as RunOrchestratorDependencies;
}

async function collectInvalidOwnedPool(timing: RunTimingMeasurement): Promise<InvalidOwnedPoolResult> {
    let destroyed = false;
    let options: WorkerPoolCreationOptions | null = null;
    let thrownError: unknown = null;

    try {
        await collectInWorkerPool({
            command: workerPoolCommand(),
            createdPool: null,
            dependencies: createDependencies(function createPool(poolOptions) {
                options = poolOptions;

                return createTestPool({
                    async destroy() {
                        destroyed = true;
                    },
                    async run() {
                        return {};
                    }
                });
            }),
            runState: createSupervisedRunState('first-failure-and-final'),
            timing
        });
    } catch (error: unknown) {
        thrownError = error;
    }

    return { destroyed, options, thrownError };
}

function loaderError(message: string): RunnerError {
    const error = new RunCollectionError(message, { cause: null }, 'loader');

    return error.runnerError();
}

type FailingCollection = {
    readonly run: () => Promise<unknown>;
    readonly hostErrors: readonly RunnerError[];
};

async function collectionFailureMessages(failing: FailingCollection): Promise<readonly string[]> {
    const pool: CreatedWorkerPool = {
        ...createTestPool({
            async destroy() {
                return undefined;
            },
            run: failing.run
        }),
        takeHostRunnerErrors() {
            return failing.hostErrors;
        }
    };
    const [ collected ] = await Promise.allSettled([
        collectInWorkerPool({
            command: workerPoolCommand(),
            createdPool: pool,
            dependencies: createDependencies(function failCreateWorkerPool(): CreatedWorkerPool {
                throw new Error('Expected provided pool.');
            }),
            runState: createSupervisedRunState('first-failure-and-final'),
            timing: null
        })
    ]);
    const failure: unknown = collected.status === 'rejected' ? collected.reason : null;

    return failure instanceof RunCollectionError
        ? failure.runnerErrors().map(function toMessage(error) {
            return error.message;
        })
        : [];
}

function missingTimeoutCallback(): never {
    throw new Error('Expected collection timeout.');
}

export const testNode = suite('Worker pool collection', [
    test('uses a provided pool without destroying it', async function (scope) {
        let destroyed = false;
        const runState = createSupervisedRunState('first-failure-and-final');
        const pool = createTestPool({
            async destroy() {
                destroyed = true;
            },
            async run(_task, _options, readHostOutputSink) {
                readHostOutputSink()?.('stdout', new Uint8Array([ 65 ]));

                return await collection();
            }
        });
        const result = await collectInWorkerPool({
            command: workerPoolCommand(),
            createdPool: pool,
            dependencies: createDependencies(function failCreateWorkerPool(): CreatedWorkerPool {
                throw new Error('Expected provided pool.');
            }),
            runState,
            timing: null
        });

        scope.assert.equal(result.collectedPlan.files.length, 0);
        scope.assert.equal(destroyed, false);
        scope.assert.equal(runState.artifacts().length, 1);

        return scope.assert.collect();
    }),
    test(
        'destroys owned pools after invalid collection results',
        async function (scope) {
            const clock = createDeterministicClock({ initialUnixEpochMicroseconds: 0n });
            const timing = createRunTimingMeasurement(clock);
            const result = await collectInvalidOwnedPool(timing);

            scope.assert.equal(result.thrownError instanceof RunCollectionError, true);
            scope.assert.equal(result.options?.timing, timing);
            scope.assert.equal(result.destroyed, true);
            scope.assert.deepEqual(
                timing.report().spans.map(function toKind(span) {
                    return span.kind;
                }),
                [ 'worker-pool.start', 'worker-pool.ready', 'worker-pool.shutdown' ]
            );

            return scope.assert.collect();
        }
    ),
    test(
        'destroys owned pools after successful collection',
        async function (scope) {
            let destroyed = false;
            let optionHasTiming = true;
            const result = await collectInWorkerPool({
                command: workerPoolCommand(),
                createdPool: null,
                dependencies: createDependencies(function createPool(poolOptions) {
                    optionHasTiming = Object.hasOwn(poolOptions, 'timing');

                    return createTestPool({
                        async destroy() {
                            destroyed = true;
                        },
                        async run() {
                            return await collection();
                        }
                    });
                }),
                runState: createSupervisedRunState('first-failure-and-final'),
                timing: null
            });

            scope.assert.equal(result.collectedPlan.files.length, 0);
            scope.assert.equal(optionHasTiming, false);
            scope.assert.equal(destroyed, true);

            return scope.assert.collect();
        }
    ),
    test('reports every collection error returned by the worker', async function (scope) {
        const messages = await collectionFailureMessages({
            async run() {
                return {
                    collectionErrors: [ loaderError('first invalid module'), loaderError('second invalid module') ]
                };
            },
            hostErrors: []
        });

        scope.assert.deepEqual(messages, [ 'first invalid module', 'second invalid module' ]);

        return scope.assert.collect();
    }),
    test('reports why the worker task failed', async function (scope) {
        const messages = await collectionFailureMessages({
            async run() {
                throw new Error('Worker exited unexpectedly');
            },
            hostErrors: []
        });

        scope.assert.deepEqual(messages, [ 'Worker exited unexpectedly' ]);

        return scope.assert.collect();
    }),
    test('reports the host failure instead of the task it aborted', async function (scope) {
        const messages = await collectionFailureMessages({
            async run() {
                throw new Error('The task has been aborted');
            },
            hostErrors: [ loaderError('Host ran out of memory') ]
        });

        scope.assert.deepEqual(messages, [ 'Host ran out of memory' ]);

        return scope.assert.collect();
    }),
    test('reports host failures together with errors returned by the worker', async function (scope) {
        const messages = await collectionFailureMessages({
            async run() {
                return { collectionErrors: [ loaderError('invalid module') ] };
            },
            hostErrors: [ loaderError('Host ran out of memory') ]
        });

        scope.assert.deepEqual(messages, [ 'Host ran out of memory', 'invalid module' ]);

        return scope.assert.collect();
    }),
    test(
        'reports collection timeouts as terminal failures',
        async function (scope) {
            let timeoutCallback: TimeoutCallback = missingTimeoutCallback;
            const runState = createSupervisedRunState('first-failure-and-final');
            let thrownError: unknown = null;

            try {
                await collectInWorkerPool({
                    command: workerPoolCommand(),
                    createdPool: createTestPool({
                        async destroy() {
                            return undefined;
                        },
                        async run() {
                            timeoutCallback();

                            return collection();
                        }
                    }),
                    dependencies: createTimeoutDependencies(
                        function failCreateWorkerPool(): CreatedWorkerPool {
                            throw new Error('Expected provided pool.');
                        },
                        function writeTimeoutCallback(callback) {
                            timeoutCallback = callback;
                        }
                    ),
                    runState,
                    timing: null
                });
            } catch (error: unknown) {
                thrownError = error;
            }

            scope.assert.equal(thrownError instanceof RunCollectionError, true);
            scope.assert.equal(
                runState.runnerErrors()[0]?.message,
                'Worker-pool collection exceeded collection timeout.'
            );

            return scope.assert.collect();
        }
    )
]);
