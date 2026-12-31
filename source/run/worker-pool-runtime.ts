import { currentResourceCheckBroker } from './resource-check-broker.ts';
import type { WorkerPoolLifecycleIdentity } from './worker-pool-protocol.ts';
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
    RunInvocationOptions,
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
    WorkerPoolProcessUsageTracker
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
import { createWorkerExecutionPool, type WorkerPoolExecutionFacts } from './worker-pool-construction.ts';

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
    readonly timing?: RunInvocationOptions['timing'];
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
    readonly timing?: RunInvocationOptions['timing'];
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

export function runStartTimeFromMilliseconds(milliseconds: number): string {
    const startedAt = new Date(milliseconds);

    return startedAt.toISOString();
}

export function workerPoolExecutionFacts(resolvedRun: ResolvedRun): WorkerPoolExecutionFacts {
    if (resolvedRun.facts.execution.processModel !== 'worker-pool') {
        throw new Error('Worker-pool execution requires worker-pool execution facts.');
    }

    return resolvedRun.facts.execution;
}

export function workerPoolCollectedPlan(resolvedRun: ResolvedRun): CollectedRunPlan {
    if (resolvedRun.plan.kind !== 'worker-pool') {
        throw new Error('Worker-pool execution requires a worker-pool collected plan.');
    }

    return resolvedRun.plan.collectedPlan;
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
    const { destroyPool, pool } = createWorkerExecutionPool(
        input,
        placementPlan,
        workerPoolExecutionFacts(input.resolvedRun)
    );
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
