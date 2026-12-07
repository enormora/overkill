import {
    MessageChannel as NodeMessageChannel,
    type MessagePort as NodeMessagePort
} from 'node:worker_threads';
import type { BenchmarkProfilePass } from '../engine/benchmark-profiling.ts';
import type {
    BenchmarkProfileConfig,
    HostProcess,
    IntegrationProfileConfig,
    MaxConcurrency,
    ProcessBudgets,
    Scheduling
} from '../config/types.ts';
import type {
    AttemptId,
    WorkId,
    ReporterEvent,
    RunnerError,
    RunResult,
    RunTimingSpan
} from '../packages/engine/engine.entry-point.ts';
import type { ResourceCheckEndpoint } from './resource-check-channel.ts';
import type { SnapshotRun } from './snapshot-wire.ts';
import type { AttachmentEndpoint } from './attachment-protocol.ts';
import type { DefinitionLocationCapture } from './definition-location-capture.ts';
import type { PlacementAttemptId, PlacementWorkerId, TraceWorkUnitId } from './placement-trace.ts';
import type {
    FrozenFamilyDefinition,
    ReplayWire,
    FrozenWorkloadInput,
    RunFacts,
    CollectedRunPlan,
    RunCommand,
    RunCollectionRoot,
    RunTestFamily
} from './run-types.ts';
import type {
    ResourceBoundaryUseCount
} from './resource-lifecycle-boundaries.ts';
import type {
    ResourceProjectionRecords
    // eslint-disable-next-line import/max-dependencies -- This orchestration boundary consumes the resource-check protocol directly.
} from './resource-lifecycle-projection.ts';

type RunEngineSelection = RunCommand['engine'];

export type WorkerPoolCommand = {
    readonly implementations: RunFacts['implementations'];
    readonly implementationContext: { readonly projectRoot: string; };
    readonly propertyPolicy: RunFacts['execution']['propertyPolicy'];
    readonly snapshots: SnapshotRun | null;
    readonly capture: RunCommand['request']['capture'];
    readonly replay: ReplayWire | null;
    readonly seed: string;
    readonly benchmarkProfilePass?: BenchmarkProfilePass | undefined;
    readonly benchmarkNormalization: RunFacts['benchmarkNormalization'];
    readonly benchmarkGarbageCollection: BenchmarkProfileConfig['garbageCollection'] | null;
    readonly attachmentEndpoint: AttachmentEndpoint | null;
    readonly debug: RunFacts['execution']['debug'];
    readonly failureArtifacts: RunFacts['execution']['failureArtifacts'];
    readonly retryPolicy: IntegrationProfileConfig['retries'];
    readonly collectionTimeoutMilliseconds: number;
    readonly cwd: string;
    readonly definitionLocationCapture: DefinitionLocationCapture;
    readonly engine: Exclude<RunEngineSelection, { readonly kind: 'instance'; }>;
    readonly hardTimeoutMilliseconds: number;
    readonly hostProcess: HostProcess;
    readonly maxConcurrency: MaxConcurrency;
    readonly paths: readonly string[];
    readonly processBudgets: ProcessBudgets;
    readonly processUsageSamplingIntervalMilliseconds: number;
    readonly root: RunCollectionRoot;
    readonly scheduling: Scheduling;
    readonly family: FrozenFamilyDefinition | null;
    readonly testFamily: RunTestFamily;
    readonly timeoutMilliseconds: number;
    readonly workerLifecycle: 'fresh-worker-per-unit' | 'reuse';
};

export const workerPoolRunResourceOwnerLane = 'run-resource-owner';

export type WorkerPoolAssignedUnit = {
    readonly attempt: PlacementAttemptId;
    readonly traceUnit: TraceWorkUnitId;
    readonly work: readonly WorkId[];
};

type WorkerPoolCollectTask<Port extends WorkerTaskPort = NodeMessagePort> = {
    readonly command: WorkerPoolCommand;
    readonly kind: 'collect';
    readonly port: Port;
};

export type WorkerPoolLifecycleIdentity = {
    readonly endpoint: ResourceCheckEndpoint | null;
    readonly token: string;
};

export type WorkerPoolRunTask<Port extends WorkerTaskPort = NodeMessagePort> = {
    readonly workloadInputs: readonly FrozenWorkloadInput[];
    readonly assignedUnits: readonly WorkerPoolAssignedUnit[];
    readonly assignedWork: readonly WorkId[];
    readonly boundaryUseCounts: readonly ResourceBoundaryUseCount[];
    readonly command: WorkerPoolCommand;
    readonly kind: 'run';
    readonly lane: string;
    readonly lifecycle: WorkerPoolLifecycleIdentity;
    readonly port: Port;
    readonly projectedResources: ResourceProjectionRecords;
    readonly runWork: readonly WorkId[] | null;
    readonly startedAtMilliseconds: number;
};

type WorkerPoolAcquireRunResourcesTask<Port extends WorkerTaskPort = NodeMessagePort> = {
    readonly workloadInputs: readonly FrozenWorkloadInput[];
    readonly assignedWork: readonly WorkId[];
    readonly boundaryKeys: readonly string[];
    readonly boundaryUseCounts: readonly ResourceBoundaryUseCount[];
    readonly command: WorkerPoolCommand;
    readonly kind: 'acquire-run-resources';
    readonly lane: string;
    readonly lifecycle: WorkerPoolLifecycleIdentity;
    readonly port: Port;
};

type WorkerPoolCompleteResourceOwnerWorkTask<Port extends WorkerTaskPort = NodeMessagePort> = {
    readonly boundaryKeys: readonly string[];
    readonly kind: 'complete-resource-owner-work';
    readonly lane: string;
    readonly lifecycle: WorkerPoolLifecycleIdentity;
    readonly port: Port;
};

type WorkerPoolDisposeRunResourcesTask<Port extends WorkerTaskPort = NodeMessagePort> = {
    readonly kind: 'dispose-run-resources';
    readonly lane: string;
    readonly lifecycle: WorkerPoolLifecycleIdentity;
    readonly port: Port;
};

type WorkerPoolDisposeLaneLifecycleTask<Port extends WorkerTaskPort = NodeMessagePort> = {
    readonly kind: 'dispose-lane-lifecycle';
    readonly lane: string;
    readonly lifecycle: WorkerPoolLifecycleIdentity;
    readonly port: Port;
};

export type WorkerPoolPrepareResourcesTask<Port extends WorkerTaskPort = NodeMessagePort> = {
    readonly kind: 'prepare-resource-artifacts';
    readonly work: WorkId;
    readonly attempt: AttemptId;
    readonly lane: string;
    readonly lifecycle: WorkerPoolLifecycleIdentity;
    readonly attachmentEndpoint: AttachmentEndpoint | null;
    readonly port: Port;
};
export type WorkerPoolPreparationReply = {
    readonly kind: 'resource-artifacts-prepared';
    readonly request: string;
    readonly runnerErrors: readonly RunnerError[];
};
type WorkerPoolTasksByKind = {
    readonly prepareResources: WorkerPoolPrepareResourcesTask;
    readonly acquireRunResources: WorkerPoolAcquireRunResourcesTask;
    readonly collect: WorkerPoolCollectTask;
    readonly completeResourceOwnerWork: WorkerPoolCompleteResourceOwnerWorkTask;
    readonly disposeLaneLifecycle: WorkerPoolDisposeLaneLifecycleTask;
    readonly disposeRunResources: WorkerPoolDisposeRunResourcesTask;
    readonly run: WorkerPoolRunTask;
};

export type WorkerPoolTask = WorkerPoolTasksByKind[keyof WorkerPoolTasksByKind];
export type WorkerTaskPort = {
    readonly postMessage: NodeMessagePort['postMessage'];
    readonly close: () => void;
    readonly on: (event: 'message', listener: (message: WorkerPoolPreparationReply) => void) => unknown;
    readonly off: (event: 'close' | 'message', listener: (message: WorkerPoolPreparationReply) => void) => unknown;
    readonly once: (event: 'close', listener: () => void) => unknown;
};
type WorkerCollectTask = WorkerPoolCollectTask<WorkerTaskPort>;
export type WorkerRunTask = WorkerPoolRunTask<WorkerTaskPort>;
export type WorkerResourceTask = WorkerPoolAcquireRunResourcesTask<WorkerTaskPort>;
export type WorkerDisposeResourcesTask = WorkerPoolDisposeRunResourcesTask<WorkerTaskPort>;
export type WorkerCompleteResourcesTask = WorkerPoolCompleteResourceOwnerWorkTask<WorkerTaskPort>;
export type WorkerDisposeLaneTask = WorkerPoolDisposeLaneLifecycleTask<WorkerTaskPort>;
type WorkerPrepareResourcesTask = WorkerPoolPrepareResourcesTask<WorkerTaskPort>;
type WorkerTasks = readonly [
    WorkerCollectTask,
    WorkerRunTask,
    WorkerResourceTask,
    WorkerDisposeResourcesTask,
    WorkerCompleteResourcesTask,
    WorkerDisposeLaneTask,
    WorkerPrepareResourcesTask
];
export type WorkerTask = WorkerTasks[number];

type WorkerPoolOutputMessage = {
    readonly capturedAtMicroseconds: number;
    readonly chunk: Uint8Array;
    readonly kind: 'output';
    readonly stream: 'stderr' | 'stdout';
};

type WorkerPoolReporterMessage = {
    readonly event: ReporterEvent;
    readonly kind: 'event';
};

type WorkerPoolUnitCompletedMessage = {
    readonly attempt: PlacementAttemptId;
    readonly durationMicroseconds: number;
    readonly kind: 'attempt-completed';
};

type WorkerPoolUnitStartedMessage = {
    readonly attempt: PlacementAttemptId;
    readonly kind: 'attempt-started';
    readonly workerId: PlacementWorkerId;
};

type WorkerPoolTimingMessage = {
    readonly kind: 'timing';
    readonly span: RunTimingSpan;
};

type WorkerPoolTaskMessagesCompleted = {
    readonly kind: 'task-messages-completed';
};

type WorkerPoolMessagesByKind = {
    readonly prepareResources: {
        readonly kind: 'prepare-resource-artifacts';
        readonly request: string;
        readonly work: WorkId;
        readonly attempt: AttemptId;
    };
    readonly event: WorkerPoolReporterMessage;
    readonly output: WorkerPoolOutputMessage;
    readonly timing: WorkerPoolTimingMessage;
    readonly attemptCompleted: WorkerPoolUnitCompletedMessage;
    readonly attemptStarted: WorkerPoolUnitStartedMessage;
    readonly taskMessagesCompleted: WorkerPoolTaskMessagesCompleted;
};

export type WorkerPoolMessage = WorkerPoolMessagesByKind[keyof WorkerPoolMessagesByKind];

export type WorkerPoolMessageChannel = {
    readonly reply: (reply: WorkerPoolPreparationReply) => void;
    readonly close: () => void;
    readonly messagesCompleted: Promise<undefined>;
    readonly port: NodeMessagePort;
};

export function createWorkerPoolMessageChannel(
    receiveMessage: (message: WorkerPoolMessage) => void
): WorkerPoolMessageChannel {
    const { port1, port2 } = new NodeMessageChannel();
    const messagesCompleted = Promise.withResolvers<undefined>();

    port2.on('message', function receiveWorkerMessage(message: WorkerPoolMessage) {
        receiveMessage(message);

        if (message.kind === 'task-messages-completed') {
            messagesCompleted.resolve(undefined);
        }
    });

    return {
        reply(reply) {
            port2.postMessage(reply, []);
        },
        close() {
            messagesCompleted.resolve(undefined);
            port1.close();
            port2.close();
        },
        messagesCompleted: messagesCompleted.promise,
        port: port1
    };
}

export type WorkerPoolCollection = {
    readonly collectedPlan: CollectedRunPlan;
    readonly runnerErrors: readonly RunnerError[];
};

export type WorkerPoolRunOutput = {
    readonly results: readonly {
        readonly result: RunResult;
        readonly traceUnit: TraceWorkUnitId;
    }[];
};

export type WorkerPoolRunResourceOutput = {
    readonly projectedResources: ResourceProjectionRecords;
    readonly runnerErrors: readonly RunnerError[];
};

export type WorkerPoolDisposeResourceOutput = {
    readonly runnerErrors: readonly RunnerError[];
};
