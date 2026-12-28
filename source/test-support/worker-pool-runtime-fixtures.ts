import { createDeterministicClock } from '@enormora/clock';
import { defaultRunEngine } from '../run/default-run-engine.ts';
import type { CreatedWorkerPool, RunOrchestratorDependencies } from '../run/run-orchestrator-dependencies.ts';
import type { WorkerPoolRunRuntime } from '../run/worker-pool-runtime.ts';
import { runtimeStatePath } from '../config/types.ts';
import { createTestExecution } from './create-test-engine.ts';
import { createMemoryHistoryStorage } from './memory-history-storage.ts';
import { benchmarkHostSnapshot } from './benchmark-host-snapshot.ts';

const fixtureSeed = 42n;

function testOnlyDependency(): never {
    throw new Error('Test fixture dependency is not configured.');
}

function doNothing(): void {
    return undefined;
}

function createFakePool(maxThreads: number, isolateWorkers: boolean): CreatedWorkerPool {
    return {
        async destroy() {
            return undefined;
        },
        options: { isolateWorkers, maxThreads },
        async run() {
            throw new Error('Fake worker pool did not receive a task implementation.');
        }
    };
}

const createFakeWorkerPool: RunOrchestratorDependencies['createWorkerPool'] = function createFakeWorkerPool(options) {
    return createFakePool(options.workerCount, options.workerLifecycle === 'fresh-worker-per-unit');
};

export function fakeWorkerPoolRuntimeDependencies(): WorkerPoolRunRuntime['dependencies'] {
    const wallClock = createDeterministicClock({ initialUnixEpochMicroseconds: 0n });
    const reporterDispatcher: RunOrchestratorDependencies['reporterDispatcher'] = {
        async createDelivery() {
            return {
                async disposeReporters() {
                    return [];
                },
                async reportEvent() {
                    return [];
                },
                async reportResult() {
                    return [];
                }
            };
        },
        async trackRunnerErrorDelivery(work) {
            return {
                deliveredRunnerErrors: [],
                result: await work(),
                undeliveredRunnerErrors: []
            };
        }
    };
    return {
        async resolveStoredCheckout() {
            return null;
        },
        async resolveStoredConfig(_cwd, config) {
            return { ...config, runtimeStateDir: runtimeStatePath(config.runtimeStateDir) };
        },
        createHistoryStorage: createMemoryHistoryStorage,
        async readRunVersions(_engine, node) {
            return { engine: null, node, packages: {} };
        },
        async maintainHistory() {
            return [];
        },
        collectBenchmarkHost: benchmarkHostSnapshot,
        collectBenchmarkCalibration: testOnlyDependency,
        availableParallelism: 2,
        createProcessUsageTracker: testOnlyDependency,
        createSeed() {
            return fixtureSeed;
        },
        createWorkerPool: createFakeWorkerPool,
        defaultEngine: defaultRunEngine,
        runtimeStateStore: {
            async read() {
                return null;
            },
            async write() {
                return undefined;
            }
        },
        discoverRunFilesWithProjectRoot: testOnlyDependency,
        createExecution(dispatcher) {
            return createTestExecution(wallClock, dispatcher, 'enabled');
        },
        execute: createTestExecution(wallClock, reporterDispatcher, 'enabled'),
        liveOutput: {
            stderr: {
                write: doNothing
            },
            stdout: {
                write: doNothing
            }
        },
        loadRunEngineModule: testOnlyDependency,
        loadRunTestModules: testOnlyDependency,
        node: { arch: 'x64', platform: 'linux', version: '26.1.1' },
        reporterDispatcher,
        runtimeCapabilityPolicy: {
            observeIpcListeners() {
                return doNothing;
            },
            observeProcessExit() {
                return doNothing;
            },
            readEnvironment() {
                return {};
            },
            readStorage() {
                return null;
            }
        },
        startSupervisedChild: testOnlyDependency,
        startWorkerPoolHost: testOnlyDependency,
        wallClock
    };
}
