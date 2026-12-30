import { currentResourceCheckBroker } from './resource-check-broker.ts';
import type { WorkerPoolLifecycleIdentity } from './worker-pool-protocol.ts';
import { workUnitIdentityKey } from './work-unit-identity.ts';
import { replayPlacementPlan } from './replay-planning.ts';
import type {
    ReporterEvent,
    ProcessUsageSnapshot,
    RunResult,
    RunnerError
} from './run-engine-primitives.ts';
import type {
    RunRuntimeAttachments,
    CollectedRunPlan,
    PlacementPlan,
    RunExecutionFacts,
    ResolvedRun,
    WorkUnit
} from './run-types.ts';
import {
    createPlacementTraceRecorder,
    type PlacementAttemptId,
    type PlacementAttemptInterruptionCause,
    type PlacementTrace,
    type PlacementTraceEntry,
    type PlacementTraceRecorder,
    type PlacementWorkerId,
    type TraceWorkUnitId
} from './placement-trace.ts';
import type {
    CreatedWorkerPool,
    RunOrchestratorDependencies,
    WorkerPoolProcessUsageTracker,
    WorkerPoolCreationOptions
} from './run-orchestrator-dependencies.ts';
import {
    createReporterDelivery,
    createReporterEventQueue,
    type ReporterEventQueue
} from './supervised-run-runtime.ts';
import {
    createStoredRunValue,
    type StoredRunValue,
    type SupervisedRunState
} from './supervised-run-state.ts';
import { createRoutedPool, type WorkerPoolRoute } from './worker-pool-routing.ts';
import {
    emptyTimingSpanMetadata,
    type RunTimingMeasurement
    // eslint-disable-next-line import/max-dependencies -- This orchestration boundary consumes the resource-check protocol directly.
} from './run-timing-collection.ts';

const workerPoolRunResourceOwnerLane = 'run-resource-owner';

export type WorkerPoolCollectionResult = {
    readonly collectedPlan: CollectedRunPlan;
    readonly runnerErrors: readonly RunnerError[];
};

type WorkerPoolTaskRuns = {
    readonly add: (taskRun: WorkerPoolTaskRun) => WorkerPoolTaskRuns;
    readonly delete: (taskRun: WorkerPoolTaskRun) => boolean;
    readonly [Symbol.iterator]: () => SetIterator<WorkerPoolTaskRun>;
    readonly size: number;
};

type WorkerPoolTaskResultList = {
    readonly flatMap: (readonly RunResult[])['flatMap'];
    readonly push: (...results: readonly RunResult[]) => number;
};

type WorkerPoolStartedCaseSet = {
    readonly add: (caseKey: string) => WorkerPoolStartedCaseSet;
    readonly has: (caseKey: string) => boolean;
    readonly size: number;
};

type WorkerPoolCompletedAttemptSet = {
    readonly add: (attempt: PlacementAttemptId) => WorkerPoolCompletedAttemptSet;
    readonly has: (attempt: PlacementAttemptId) => boolean;
};

type WorkerPoolReporterEventBuffer = {
    readonly [Symbol.iterator]: () => IterableIterator<ReporterEvent>;
    readonly clear: () => void;
    readonly push: (...events: readonly ReporterEvent[]) => number;
};

type WorkerPoolTaskRunMember = {
    readonly attempt: PlacementAttemptId;
    readonly traceUnit: TraceWorkUnitId;
    readonly unit: WorkUnit;
};

export type WorkerPoolTaskRun = {
    readonly activeAttempt: StoredRunValue<PlacementAttemptId | null>;
    readonly bufferedReporterEvents: WorkerPoolReporterEventBuffer;
    readonly completedAttempts: WorkerPoolCompletedAttemptSet;
    readonly controller: AbortController;
    readonly endedByParent: StoredRunValue<boolean>;
    readonly envelopeId: StoredRunValue<string | null>;
    readonly includeArtifacts: StoredRunValue<boolean>;
    readonly interruptionCause: StoredRunValue<PlacementAttemptInterruptionCause | null>;
    readonly leaseKind: 'hedged-duplicate' | 'primary';
    readonly lane: string;
    readonly members: readonly [WorkerPoolTaskRunMember, ...(readonly WorkerPoolTaskRunMember[])];
    readonly reporterEventsBuffered: boolean;
    readonly requeuePendingCases: StoredRunValue<boolean>;
    readonly state: SupervisedRunState;
    readonly startedCases: WorkerPoolStartedCaseSet;
    readonly workerId: StoredRunValue<PlacementWorkerId | null>;
    readonly timeout: StoredRunValue<ReturnType<RunOrchestratorDependencies['wallClock']['setTimeout']> | null>;
    readonly traceUnit: TraceWorkUnitId;
    readonly unit: WorkUnit;
};

type BufferedReporterEvent = ReturnType<
    WorkerPoolTaskRun['bufferedReporterEvents'][typeof Symbol.iterator]
> extends IterableIterator<infer Event> ? Event : never;

export function createReporterEventBuffer(): WorkerPoolTaskRun['bufferedReporterEvents'] {
    const events: BufferedReporterEvent[] = [];

    return {
        [Symbol.iterator]() {
            return events[Symbol.iterator]();
        },
        clear() {
            events.length = 0;
        },
        push(...nextEvents) {
            events.push(...nextEvents);

            return events.length;
        }
    };
}

export type WorkerPoolRunRuntime = {
    readonly attachments: RunRuntimeAttachments;
    readonly activeTasks: WorkerPoolTaskRuns;
    readonly collectedPlan: CollectedRunPlan;
    readonly collectionRunnerErrors: readonly RunnerError[];
    readonly dependencies: RunOrchestratorDependencies;
    readonly destroyPool: boolean;
    readonly finalizeResult: (completion: WorkerPoolRunCompletion) => Promise<RunResult>;
    readonly pool: CreatedWorkerPool;
    readonly poolProcessUsageTracker: WorkerPoolProcessUsageTracker | null;
    readonly placementTrace: PlacementTraceRecorder;
    readonly placementTraceEntries: readonly PlacementTraceEntry[];
    readonly previousPoolSample: StoredRunValue<ProcessUsageSnapshot | null>;
    readonly reporterDelivery: Awaited<ReturnType<typeof createReporterDelivery>>;
    readonly reporterEvents: ReporterEventQueue;
    readonly resolvedRun: ResolvedRun;
    readonly runState: SupervisedRunState;
    readonly taskResults: WorkerPoolTaskResultList;
    readonly terminalFailure: StoredRunValue<boolean>;
    readonly timing?: RunTimingMeasurement | null;
    readonly lifecycle: WorkerPoolLifecycleIdentity;
};

export type WorkerPoolRuntimeInput = {
    readonly attachments: RunRuntimeAttachments;
    readonly collectionRunnerErrors: readonly RunnerError[];
    readonly createdPool: CreatedWorkerPool | null;
    readonly dependencies: RunOrchestratorDependencies;
    readonly finalizeResult: (completion: WorkerPoolRunCompletion) => Promise<RunResult>;
    readonly resolvedRun: ResolvedRun;
    readonly runState: SupervisedRunState;
    readonly timing?: RunTimingMeasurement | null;
};

export function workerPoolPlacementTrace(runtime: WorkerPoolRunRuntime): PlacementTraceRecorder {
    return runtime.placementTrace;
}

export function createWorkerPoolPlacementTraceRecorder(): PlacementTraceRecorder {
    const recorder = createPlacementTraceRecorder();

    return recorder;
}

export type WorkerPoolRunCompletion = {
    readonly placementTrace: PlacementTrace;
    readonly result: RunResult;
};

type WorkerPoolExecutionPool = {
    readonly destroyPool: boolean;
    readonly pool: CreatedWorkerPool;
};

export function runStartTimeFromMilliseconds(milliseconds: number): string {
    const startedAt = new Date(milliseconds);

    return startedAt.toISOString();
}

type WorkerPoolExecutionFacts = Extract<RunExecutionFacts, { readonly processModel: 'worker-pool'; }>;

function copiedHostProcess(execution: WorkerPoolExecutionFacts): WorkerPoolCreationOptions['hostProcess'] {
    return execution.hostProcess.kind === 'direct'
        ? { kind: 'direct' }
        : {
            kind: 'child',
            nodeArguments: Array.from(execution.hostProcess.nodeArguments)
        };
}

export function workerPoolExecutionFacts(resolvedRun: ResolvedRun): WorkerPoolExecutionFacts {
    if (resolvedRun.facts.execution.processModel !== 'worker-pool') {
        throw new Error('Worker-pool execution requires worker-pool execution facts.');
    }

    return resolvedRun.facts.execution;
}

function unitsByKey(units: readonly WorkUnit[]): ReadonlyMap<string, WorkUnit> {
    return new Map(units.map(function toEntry(unit) {
        return [ workUnitIdentityKey(unit.id), unit ];
    }));
}

function assignedUnits(plan: PlacementPlan): readonly WorkUnit[] {
    const units = unitsByKey(plan.units);

    return plan.assignments.map(function toUnit(assignment) {
        const unit = units.get(workUnitIdentityKey(assignment.unit));

        if (unit === undefined) {
            throw new Error('Placement assignment referenced an unknown work unit.');
        }

        return unit;
    });
}

function laneLifecycle(
    laneLifecycles: ReadonlyMap<string, WorkerPoolCreationOptions['workerLifecycle']>,
    lane: string,
    workerLifecycle: WorkerPoolCreationOptions['workerLifecycle']
): WorkerPoolCreationOptions['workerLifecycle'] {
    const existingLifecycle = laneLifecycles.get(lane);

    if (existingLifecycle !== undefined && existingLifecycle !== workerLifecycle) {
        throw new Error('Placement lane cannot mix worker lifecycle policies.');
    }

    return workerLifecycle;
}

export function placementLaneLifecycles(
    plan: PlacementPlan
): ReadonlyMap<string, WorkerPoolCreationOptions['workerLifecycle']> {
    const laneLifecycles = new Map<string, WorkerPoolCreationOptions['workerLifecycle']>();
    const units = assignedUnits(plan);

    plan.assignments.forEach(function recordLaneLifecycle(assignment, index) {
        const unit = units[index];

        if (unit === undefined) {
            throw new Error('Placement assignment referenced an unknown work unit.');
        }

        laneLifecycles.set(assignment.lane, laneLifecycle(laneLifecycles, assignment.lane, unit.workerLifecycle));
    });

    return laneLifecycles;
}

type WorkerPoolOptionsInput = {
    readonly execution: WorkerPoolExecutionFacts;
    readonly resolvedRun: ResolvedRun;
    readonly timing: RunTimingMeasurement | null;
    readonly workerCount: number;
    readonly workerLifecycle: WorkerPoolCreationOptions['workerLifecycle'];
};

function workerPoolOptions(input: WorkerPoolOptionsInput): WorkerPoolCreationOptions {
    const timingOption = input.timing === null ? {} : { timing: input.timing };

    return {
        cwd: input.resolvedRun.cwd,
        hostProcess: copiedHostProcess(input.execution),
        testFamily: input.execution.testFamily,
        ...timingOption,
        workerCount: input.workerCount,
        workerLifecycle: input.workerLifecycle
    };
}

function createEmptyExecutionPool(
    input: WorkerPoolRuntimeInput,
    execution: WorkerPoolExecutionFacts
): WorkerPoolExecutionPool {
    return {
        destroyPool: input.createdPool === null,
        pool: input.createdPool ?? input.timing?.measure(
            'worker-pool.start',
            emptyTimingSpanMetadata(),
            function createTimedEmptyWorkerPool() {
                return input.dependencies.createWorkerPool(
                    workerPoolOptions({
                        execution,
                        resolvedRun: input.resolvedRun,
                        timing: input.timing ?? null,
                        workerCount: 0,
                        workerLifecycle: execution.workerLifecycle
                    })
                );
            }
        ) ?? input.dependencies.createWorkerPool(
            workerPoolOptions({
                execution,
                resolvedRun: input.resolvedRun,
                timing: input.timing ?? null,
                workerCount: 0,
                workerLifecycle: execution.workerLifecycle
            })
        )
    };
}

function createExecutionWorkerPool(
    input: WorkerPoolRuntimeInput,
    execution: WorkerPoolExecutionFacts,
    workerLifecycle: WorkerPoolCreationOptions['workerLifecycle']
): CreatedWorkerPool {
    const options = workerPoolOptions({
        execution,
        resolvedRun: input.resolvedRun,
        timing: input.timing ?? null,
        workerCount: 1,
        workerLifecycle
    });

    return input.timing?.measure(
        'worker-pool.start',
        emptyTimingSpanMetadata(),
        function createTimedWorkerPool() {
            return input.dependencies.createWorkerPool(options);
        }
    ) ?? input.dependencies.createWorkerPool(options);
}

export function workerPoolCollectedPlan(resolvedRun: ResolvedRun): CollectedRunPlan {
    if (resolvedRun.plan.kind !== 'worker-pool') {
        throw new Error('Worker-pool execution requires a worker-pool collected plan.');
    }

    return resolvedRun.plan.collectedPlan;
}

function runResourceOwnerRoutes(
    input: WorkerPoolRuntimeInput,
    execution: WorkerPoolExecutionFacts,
    needsInfrastructureOwner: boolean
): readonly WorkerPoolRoute[] {
    if (!needsInfrastructureOwner) {
        return [];
    }

    return [
        {
            lane: workerPoolRunResourceOwnerLane,
            pool: createExecutionWorkerPool(input, execution, 'reuse'),
            workerLifecycle: 'reuse'
        }
    ];
}

function shareableSingleLaneLifecycle(
    placementPlan: PlacementPlan,
    laneLifecycles: ReadonlyMap<string, WorkerPoolCreationOptions['workerLifecycle']>,
    needsInfrastructureOwner: boolean
): WorkerPoolCreationOptions['workerLifecycle'] | null {
    const [ lane ] = placementPlan.lanes;

    if (lane === undefined || placementPlan.lanes.length !== 1) {
        return null;
    }

    const workerLifecycle = laneLifecycles.get(lane.id);

    return workerLifecycle === undefined || needsInfrastructureOwner
        ? null
        : workerLifecycle;
}

function placementNeedsInfrastructureOwner(placementPlan: PlacementPlan): boolean {
    return placementPlan.resourceOwnership.owners.some(function usesInfrastructureWorker(owner) {
        return owner.placement.kind === 'infrastructure-worker';
    });
}

function reusableCollectionPool(
    pool: CreatedWorkerPool | null,
    lifecycle: WorkerPoolCreationOptions['workerLifecycle']
): CreatedWorkerPool | null {
    const requiresFreshWorker = lifecycle === 'fresh-worker-per-unit';
    return pool?.options.isolateWorkers === requiresFreshWorker ? pool : null;
}

function executionRoutes(
    input: WorkerPoolRuntimeInput,
    execution: WorkerPoolExecutionFacts,
    placementPlan: PlacementPlan,
    laneLifecycles: ReadonlyMap<string, WorkerPoolCreationOptions['workerLifecycle']>
): readonly WorkerPoolRoute[] {
    let collectionPool = input.createdPool;
    return placementPlan.lanes.map(function toRoute(lane) {
        const workerLifecycle = laneLifecycles.get(lane.id);

        if (workerLifecycle === undefined) {
            throw new Error('Placement lane has no assigned worker lifecycle.');
        }

        const shared = reusableCollectionPool(collectionPool, workerLifecycle);
        if (shared !== null) {
            collectionPool = null;
        }
        return {
            lane: lane.id,
            pool: shared ?? createExecutionWorkerPool(input, execution, workerLifecycle),
            workerLifecycle
        };
    });
}

function createLaneExecutionPool(
    input: WorkerPoolRuntimeInput,
    execution: WorkerPoolExecutionFacts,
    placementPlan: PlacementPlan
): WorkerPoolExecutionPool {
    const laneLifecycles = placementLaneLifecycles(placementPlan);
    const needsInfrastructureOwner = placementNeedsInfrastructureOwner(placementPlan);
    const singleLaneLifecycle = shareableSingleLaneLifecycle(
        placementPlan,
        laneLifecycles,
        needsInfrastructureOwner
    );

    if (singleLaneLifecycle !== null) {
        const shared = reusableCollectionPool(input.createdPool, singleLaneLifecycle);
        return {
            destroyPool: shared === null,
            pool: shared ?? createExecutionWorkerPool(input, execution, singleLaneLifecycle)
        };
    }

    const routes = executionRoutes(input, execution, placementPlan, laneLifecycles);
    const ownerRoutes = runResourceOwnerRoutes(input, execution, needsInfrastructureOwner);

    return {
        destroyPool: true,
        pool: createRoutedPool([ ...routes, ...ownerRoutes ], input.createdPool)
    };
}

function createExecutionPool(input: WorkerPoolRuntimeInput, placementPlan: PlacementPlan): WorkerPoolExecutionPool {
    const execution = workerPoolExecutionFacts(input.resolvedRun);

    if (placementPlan.lanes.length === 0) {
        return createEmptyExecutionPool(input, execution);
    }

    return createLaneExecutionPool(input, execution, placementPlan);
}

function createPoolProcessUsageTracker(
    pool: CreatedWorkerPool,
    resolvedRun: ResolvedRun,
    dependencies: RunOrchestratorDependencies
): WorkerPoolProcessUsageTracker | null {
    if (!resolvedRun.facts.execution.processUsagePolicy.measure) {
        return null;
    }

    if (pool.createProcessUsageTracker !== undefined) {
        return pool.createProcessUsageTracker({
            samplingIntervalMilliseconds: resolvedRun.facts.execution.processUsagePolicy.samplingIntervalMilliseconds
        });
    }

    return dependencies.createProcessUsageTracker({
        samplingIntervalMilliseconds: resolvedRun.facts.execution.processUsagePolicy.samplingIntervalMilliseconds
    });
}
export function workerPoolPlacementPlan(resolvedRun: ResolvedRun): PlacementPlan {
    const { placementPlan } = workerPoolExecutionFacts(resolvedRun);

    if (placementPlan === null) {
        throw new Error('Worker-pool execution requires a placement plan.');
    }

    return replayPlacementPlan(resolvedRun, placementPlan);
}

export async function createWorkerPoolRuntime(
    input: WorkerPoolRuntimeInput
): Promise<WorkerPoolRunRuntime> {
    const { collectionRunnerErrors, dependencies, finalizeResult, resolvedRun, runState } = input;
    const placementPlan = workerPoolPlacementPlan(resolvedRun);
    const execution = workerPoolExecutionFacts(resolvedRun);
    const taskResults: RunResult[] = [];
    const { destroyPool, pool } = createExecutionPool(input, placementPlan);
    const placementTrace = createPlacementTraceRecorder();

    pool.setHostOutputSink?.(function recordHostOutput(stream, chunk) {
        if (execution.capture === 'live') {
            dependencies.liveOutput[stream].write(chunk);

            return;
        }

        runState.recordCapturedOutput(stream, chunk, Number(dependencies.wallClock.currentMonotonicMicroseconds));
    });

    return {
        attachments: input.attachments,
        activeTasks: new Set(),
        collectedPlan: workerPoolCollectedPlan(resolvedRun),
        collectionRunnerErrors,
        dependencies,
        destroyPool,
        finalizeResult,
        pool,
        poolProcessUsageTracker: createPoolProcessUsageTracker(pool, resolvedRun, dependencies),
        placementTrace,
        get placementTraceEntries() {
            return placementTrace.entries();
        },
        previousPoolSample: createStoredRunValue<ProcessUsageSnapshot | null>(null),
        reporterDelivery: await createReporterDelivery(resolvedRun, dependencies),
        reporterEvents: createReporterEventQueue(),
        resolvedRun,
        runState,
        taskResults,
        terminalFailure: createStoredRunValue(false),
        timing: input.timing ?? null,
        lifecycle: {
            endpoint: currentResourceCheckBroker()?.endpoint ?? null,
            token: dependencies.createSeed().toString()
        }
    };
}
