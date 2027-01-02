import type { PlacementLane } from './run-types.ts';
import { createStoredRunValue, createSupervisedRunState } from './supervised-run-state.ts';
import type { WorkerPoolUnitLease } from './worker-pool-dispatch-state.ts';
import { unitCanUseBufferedHedging } from './worker-pool-hedged-arbitration.ts';
import type { WorkerPoolMessageChannel, WorkerPoolRunOutput } from './worker-pool-protocol.ts';
import {
    createResourcePreparationChannel,
    createWorkerPoolBatchAssignment,
    workerPoolProjectedResourcesForWork,
    type WorkerPoolResourceLifecycle
} from './worker-pool-resource-lifecycle-execution.ts';
import {
    createReporterEventBuffer,
    type WorkerPoolRunRuntime,
    type WorkerPoolTaskRun
} from './worker-pool-runtime.ts';
import { handleWorkerMessage } from './worker-pool-task-events.ts';

type TaskAttempt = WorkerPoolTaskRun['members'][number]['attempt'];

type WorkerTaskRunRequest = {
    readonly channel: WorkerPoolMessageChannel;
    readonly lane: PlacementLane;
    readonly resourceLifecycle: WorkerPoolResourceLifecycle;
    readonly runtime: WorkerPoolRunRuntime;
    readonly startedAtMilliseconds: number;
    readonly taskRun: WorkerPoolTaskRun;
};

type FileUnitRunRequest = {
    readonly lane: PlacementLane;
    readonly resourceLifecycle: WorkerPoolResourceLifecycle;
    readonly runtime: WorkerPoolRunRuntime;
    readonly startedAtMilliseconds: number;
    readonly taskRun: WorkerPoolTaskRun;
};

function observeTaskMessages(taskRun: WorkerPoolTaskRun, runtime: WorkerPoolRunRuntime): WorkerPoolMessageChannel {
    return createResourcePreparationChannel(taskRun, runtime, function receiveWorkerMessage(message) {
        handleWorkerMessage(message, taskRun, runtime);
    });
}

function isWorkerPoolRunOutput(value: unknown): value is WorkerPoolRunOutput {
    return value !== null &&
        typeof value === 'object' &&
        Object.hasOwn(value, 'results');
}

async function runWorkerTask(request: WorkerTaskRunRequest): Promise<WorkerPoolRunOutput> {
    const assignment = createWorkerPoolBatchAssignment(request.runtime, request.taskRun.members);
    const runWork = assignment.usesAssignedWork ? assignment.assignedWork : request.resourceLifecycle.runWork;
    const output: unknown = await request.runtime.pool.run({
        assignedUnits: request.taskRun.members.map(function toAssignedUnit(member) {
            return { attempt: member.attempt, traceUnit: member.traceUnit, work: member.unit.work };
        }),
        assignedWork: assignment.assignedWork,
        workloadInputs: assignment.workloadInputs,
        boundaryUseCounts: [],
        command: {
            ...assignment.command,
            attachmentEndpoint: request
                .runtime
                .attachments
                ?.branchEndpoint(request.taskRun, request.taskRun.includeArtifacts.read) ?? null
        },
        kind: 'run',
        lane: request
            .lane
            .id,
        lifecycle: request.runtime.lifecycle,
        port: request.channel.port,
        projectedResources: workerPoolProjectedResourcesForWork(
            request.resourceLifecycle,
            runWork
        ),
        runWork: assignment.leaseOwnsResources ? null : runWork,
        startedAtMilliseconds: request.startedAtMilliseconds
    }, {
        name: 'runTask',
        signal: request.taskRun.controller.signal,
        transferList: [ request.channel.port ]
    });

    if (!isWorkerPoolRunOutput(output)) {
        throw new Error('Worker-pool task returned an invalid result.');
    }

    return output;
}

export async function runFileUnit(request: FileUnitRunRequest): Promise<WorkerPoolRunOutput> {
    const channel = observeTaskMessages(request.taskRun, request.runtime);

    try {
        const output = await runWorkerTask({ ...request, channel });

        await channel.messagesCompleted;

        return output;
    } finally {
        channel.close();
    }
}

export function createTaskRun(lease: WorkerPoolUnitLease, runtime: WorkerPoolRunRuntime): WorkerPoolTaskRun {
    const workerId = createStoredRunValue<ReturnType<WorkerPoolTaskRun['workerId']['read']>>(null);
    return {
        activeAttempt: createStoredRunValue<TaskAttempt | null>(null),
        bufferedReporterEvents: createReporterEventBuffer(),
        completedAttempts: new Set(),
        controller: new AbortController(),
        endedByParent: createStoredRunValue(false),
        envelopeId: createStoredRunValue(lease.envelopeId),
        includeArtifacts: createStoredRunValue(true),
        interruptionCause: createStoredRunValue<
            ReturnType<WorkerPoolTaskRun['interruptionCause']['read']>
        >(null),
        lane: lease.lane.id,
        leaseKind: lease.kind,
        members: lease.members,
        reporterEventsBuffered: lease.members.length === 1 && unitCanUseBufferedHedging(runtime, lease.unit),
        requeuePendingCases: createStoredRunValue(false),
        state: createSupervisedRunState(
            runtime.resolvedRun.facts.execution.retries?.artifacts ?? 'first-failure-and-final',
            runtime.resolvedRun.facts.execution.failureArtifacts.capturedOutputBytes,
            function workerBoundary() {
                const timestamp = new Date(runtime.dependencies.wallClock.currentUnixEpochMilliseconds);
                return {
                    workerId: workerId.read(),
                    nodeVersion: null,
                    timestamp: timestamp.toISOString(),
                    source: 'boundary-captured',
                    processUsageSamplingIntervalMilliseconds:
                        runtime.resolvedRun.facts.execution.processUsagePolicy.samplingIntervalMilliseconds
                };
            }
        ),
        startedCases: new Set(),
        timeout: createStoredRunValue<
            ReturnType<WorkerPoolRunRuntime['dependencies']['wallClock']['setTimeout']> | null
        >(null),
        traceUnit: lease.traceUnit,
        unit: lease.unit,
        workerId
    };
}
