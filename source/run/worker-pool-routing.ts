import type { WorkerLifecycle } from '../config/types.ts';
import type {
    ProcessUsageSnapshot,
    RunProcessUsage
} from './run-engine-primitives.ts';
import type {
    CreatedWorkerPool,
    WorkerPoolProcessUsageTracker
} from './run-orchestrator-dependencies.ts';
import { createProcessUsageFromSamples } from './process-usage.ts';
import type { WorkerPoolTask } from './worker-pool-protocol.ts';
import { isWorkerPoolTaskKind } from './worker-pool-task-validation.ts';

export type WorkerPoolRoute = {
    readonly lane: string | null;
    readonly pool: CreatedWorkerPool;
    readonly workerLifecycle: WorkerLifecycle;
};

function routeForLifecycle(
    routes: readonly WorkerPoolRoute[],
    workerLifecycle: WorkerLifecycle
): WorkerPoolRoute {
    const route = routes.find(function hasWorkerLifecycle(candidate) {
        return candidate.workerLifecycle === workerLifecycle;
    });

    if (route === undefined) {
        throw new Error(`Worker-pool task has no "${workerLifecycle}" route.`);
    }

    return route;
}

function routeForLane(
    routes: readonly WorkerPoolRoute[],
    lane: string
): WorkerPoolRoute {
    const route = routes.find(function hasLane(candidate) {
        return candidate.lane === lane;
    });

    if (route === undefined) {
        throw new Error(`Worker-pool task has no "${lane}" route.`);
    }

    return route;
}

function isWorkerPoolTask(value: unknown): value is WorkerPoolTask {
    return typeof value === 'object' &&
        value !== null &&
        isWorkerPoolTaskKind(Reflect.get(value, 'kind'));
}

type ExecutableWorkerTaskKind = 'acquire-run-resources' | 'collect' | 'run';
type LifecycleWorkerTask = Exclude<WorkerPoolTask, { readonly kind: ExecutableWorkerTaskKind; }>;

function isCompletionTask(task: WorkerPoolTask): boolean {
    return task.kind === 'complete-resource-owner-work';
}

function isLaneDisposalTask(task: WorkerPoolTask): boolean {
    return task.kind === 'dispose-lane-lifecycle';
}

function isRunDisposalTask(task: WorkerPoolTask): boolean {
    return task.kind === 'dispose-run-resources';
}

function isLifecycleWorkerTask(task: WorkerPoolTask): task is LifecycleWorkerTask {
    return task.kind === 'prepare-resource-artifacts' || isCompletionTask(task) || isLaneDisposalTask(task) ||
        isRunDisposalTask(task);
}

function taskWorkerLifecycle(task: unknown): WorkerLifecycle {
    if (!isWorkerPoolTask(task)) {
        throw new Error('Worker-pool received an invalid task.');
    }

    if (isLifecycleWorkerTask(task)) {
        return 'reuse';
    }

    return task.command.workerLifecycle;
}

function taskLane(task: unknown): string | null {
    if (!isWorkerPoolTask(task)) {
        throw new Error('Worker-pool received an invalid task.');
    }

    return task.kind === 'collect' ? null : task.lane;
}

function routeForTask(routes: readonly WorkerPoolRoute[], task: unknown): WorkerPoolRoute {
    const lane = taskLane(task);

    return lane === null ? routeForLifecycle(routes, taskWorkerLifecycle(task)) : routeForLane(routes, lane);
}

function uniqueSorted(values: readonly string[]): readonly string[] {
    return Array.from(new Set(values)).toSorted(function compareText(left, right) {
        return left.localeCompare(right);
    });
}

function combinedSnapshot(samples: readonly ProcessUsageSnapshot[]): ProcessUsageSnapshot {
    const firstSample = samples[0];

    if (firstSample === undefined) {
        throw new Error('Routed worker-pool process usage tracking requires at least one sample.');
    }

    return {
        activeResourceCount: samples.reduce(function sumActiveResources(total, sample) {
            return total + sample.activeResourceCount;
        }, 0),
        activeResourceTypes: uniqueSorted(samples.flatMap(function toActiveTypes(sample) {
            return sample.activeResourceTypes;
        })),
        capturedAtMicroseconds: Math.max(...samples.map(function toCapturedAt(sample) {
            return sample.capturedAtMicroseconds;
        })),
        javaScriptEngineHeapBytes: samples.reduce(function sumHeap(total, sample) {
            return total + sample.javaScriptEngineHeapBytes;
        }, 0),
        residentSetBytes: samples.reduce(function sumResidentSet(total, sample) {
            return total + sample.residentSetBytes;
        }, 0)
    };
}

function createRoutedProcessUsage(
    usages: readonly RunProcessUsage[],
    samples: readonly ProcessUsageSnapshot[]
): RunProcessUsage {
    const start = combinedSnapshot(usages.map(function toStart(usage) {
        return usage.start;
    }));
    const end = combinedSnapshot(usages.map(function toEnd(usage) {
        return usage.end;
    }));

    return createProcessUsageFromSamples(start, end, [ start, ...samples, end ]);
}

function createRoutedProcessUsageTracker(
    trackers: readonly WorkerPoolProcessUsageTracker[]
): WorkerPoolProcessUsageTracker {
    const latestSamples = new Map<number, ProcessUsageSnapshot>();
    let combinedSamples: readonly ProcessUsageSnapshot[] = [];

    return {
        finish() {
            return createRoutedProcessUsage(
                trackers.map(function finishTracker(tracker) {
                    return tracker.finish();
                }),
                combinedSamples
            );
        },
        start(onSample) {
            trackers.forEach(function startTracker(tracker, index) {
                tracker.start(function recordSample(sample) {
                    latestSamples.set(index, sample);

                    if (latestSamples.size === trackers.length) {
                        const combined = combinedSnapshot(Array.from(latestSamples.values()));

                        combinedSamples = [ ...combinedSamples, combined ];
                        onSample?.(combined);
                    }
                });
            });
        },
        async waitForStart() {
            await Promise.all(trackers.map(async function waitForTracker(tracker) {
                await tracker.waitForStart?.();
            }));
        }
    };
}

export function createRoutedPool(
    routes: readonly WorkerPoolRoute[],
    collectionPool: CreatedWorkerPool | null
): CreatedWorkerPool {
    const basePool: CreatedWorkerPool = {
        async destroy() {
            await Promise.all(routes.map(async function destroyRoute(route) {
                if (route.pool !== collectionPool) {
                    await route.pool.destroy();
                }
            }));
        },
        options: {
            isolateWorkers: routes.some(function hasFreshWorkers(route) {
                return route.workerLifecycle === 'fresh-worker-per-unit';
            }),
            maxThreads: routes.reduce(function sumThreads(total, route) {
                return total + route.pool.options.maxThreads;
            }, 0)
        },
        async run(task, options) {
            return await routeForTask(routes, task).pool.run(task, options);
        },
        setHostOutputSink(sink) {
            for (const route of routes) {
                route.pool.setHostOutputSink?.(sink);
            }
        },
        takeHostRunnerErrors() {
            return routes.flatMap(function takeRouteErrors(route) {
                return route.pool.takeHostRunnerErrors?.() ?? [];
            });
        }
    };

    if (
        routes.every(function routeProvidesTracker(route) {
            return route.pool.createProcessUsageTracker !== undefined;
        })
    ) {
        return {
            ...basePool,
            createProcessUsageTracker(options) {
                return createRoutedProcessUsageTracker(routes.map(function toTracker(route) {
                    const tracker = route.pool.createProcessUsageTracker?.(options);

                    if (tracker === undefined) {
                        throw new Error('Routed worker-pool lost process usage tracking support.');
                    }

                    return tracker;
                }));
            }
        };
    }

    return basePool;
}
