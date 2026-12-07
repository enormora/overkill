import { types } from 'node:util';
import { boundDiagnosticText } from '../compare/diagnostic-text.ts';
import { readDiagnosticError } from '../compare/serialized-value.ts';
import type { RunnerError } from '../engine/run-result.ts';
import type { ProcessUsageSnapshot, RunProcessUsage } from '../engine/process-usage.ts';
import type { WorkerPoolCreationOptions } from './run-orchestrator-dependencies.ts';
import type {
    WorkerPoolMessage,
    WorkerPoolTask,
    WorkerPoolPrepareResourcesTask,
    WorkerPoolPreparationReply
} from './worker-pool-protocol.ts';

export const workerPoolHostCorrelationId = 'worker-pool-host';

type WorkerPoolCollectTask = Extract<WorkerPoolTask, { readonly kind: 'collect'; }>;
type WorkerPoolRunTask = Extract<WorkerPoolTask, { readonly kind: 'run'; }>;
type WorkerPoolAcquireRunResourcesTask = Extract<WorkerPoolTask, { readonly kind: 'acquire-run-resources'; }>;
type WorkerPoolCompleteResourceOwnerWorkTask = Extract<WorkerPoolTask, {
    readonly kind: 'complete-resource-owner-work';
}>;
type WorkerPoolDisposeRunResourcesTask = Extract<WorkerPoolTask, { readonly kind: 'dispose-run-resources'; }>;
type WorkerPoolDisposeLaneLifecycleTask = Extract<WorkerPoolTask, { readonly kind: 'dispose-lane-lifecycle'; }>;
type WorkerPoolCollectTaskWithoutPort = {
    readonly command: WorkerPoolCollectTask['command'];
    readonly kind: 'collect';
};
type WorkerPoolRunTaskWithoutPort = {
    readonly assignedUnits: WorkerPoolRunTask['assignedUnits'];
    readonly assignedWork: WorkerPoolRunTask['assignedWork'];
    readonly workloadInputs: WorkerPoolRunTask['workloadInputs'];
    readonly boundaryUseCounts: WorkerPoolRunTask['boundaryUseCounts'];
    readonly command: WorkerPoolRunTask['command'];
    readonly kind: 'run';
    readonly lane: WorkerPoolRunTask['lane'];
    readonly lifecycle: WorkerPoolRunTask['lifecycle'];
    readonly projectedResources: WorkerPoolRunTask['projectedResources'];
    readonly runWork: WorkerPoolRunTask['runWork'];
    readonly startedAtMilliseconds: WorkerPoolRunTask['startedAtMilliseconds'];
};
type WorkerPoolAcquireRunResourcesTaskWithoutPort = {
    readonly assignedWork: WorkerPoolAcquireRunResourcesTask['assignedWork'];
    readonly workloadInputs: WorkerPoolAcquireRunResourcesTask['workloadInputs'];
    readonly boundaryKeys: WorkerPoolAcquireRunResourcesTask['boundaryKeys'];
    readonly boundaryUseCounts: WorkerPoolAcquireRunResourcesTask['boundaryUseCounts'];
    readonly command: WorkerPoolAcquireRunResourcesTask['command'];
    readonly kind: 'acquire-run-resources';
    readonly lane: WorkerPoolAcquireRunResourcesTask['lane'];
    readonly lifecycle: WorkerPoolAcquireRunResourcesTask['lifecycle'];
};
type WorkerPoolCompleteResourceOwnerWorkTaskWithoutPort = {
    readonly boundaryKeys: WorkerPoolCompleteResourceOwnerWorkTask['boundaryKeys'];
    readonly kind: 'complete-resource-owner-work';
    readonly lane: WorkerPoolCompleteResourceOwnerWorkTask['lane'];
    readonly lifecycle: WorkerPoolCompleteResourceOwnerWorkTask['lifecycle'];
};
type WorkerPoolDisposeRunResourcesTaskWithoutPort = {
    readonly kind: 'dispose-run-resources';
    readonly lane: WorkerPoolDisposeRunResourcesTask['lane'];
    readonly lifecycle: WorkerPoolDisposeRunResourcesTask['lifecycle'];
};
type WorkerPoolDisposeLaneLifecycleTaskWithoutPort = {
    readonly kind: 'dispose-lane-lifecycle';
    readonly lane: WorkerPoolDisposeLaneLifecycleTask['lane'];
    readonly lifecycle: WorkerPoolDisposeLaneLifecycleTask['lifecycle'];
};
type WorkerPoolPrepareResourcesTaskWithoutPort = {
    readonly kind: 'prepare-resource-artifacts';
    readonly work: WorkerPoolPrepareResourcesTask['work'];
    readonly attempt: WorkerPoolPrepareResourcesTask['attempt'];
    readonly lane: WorkerPoolPrepareResourcesTask['lane'];
    readonly lifecycle: WorkerPoolPrepareResourcesTask['lifecycle'];
    readonly attachmentEndpoint: WorkerPoolPrepareResourcesTask['attachmentEndpoint'];
};
type WorkerPoolTasksWithoutPortByKind = {
    readonly prepareResources: WorkerPoolPrepareResourcesTaskWithoutPort;
    readonly acquireRunResources: WorkerPoolAcquireRunResourcesTaskWithoutPort;
    readonly collect: WorkerPoolCollectTaskWithoutPort;
    readonly completeResourceOwnerWork: WorkerPoolCompleteResourceOwnerWorkTaskWithoutPort;
    readonly disposeLaneLifecycle: WorkerPoolDisposeLaneLifecycleTaskWithoutPort;
    readonly disposeRunResources: WorkerPoolDisposeRunResourcesTaskWithoutPort;
    readonly run: WorkerPoolRunTaskWithoutPort;
};

export type WorkerPoolTaskWithoutPort = WorkerPoolTasksWithoutPortByKind[keyof WorkerPoolTasksWithoutPortByKind];

export type SerializedError = {
    readonly code: string | null;
    readonly message: string;
    readonly name: string;
    readonly permission: string | null;
    readonly resource: string | null;
    readonly stack: string | null;
};

type SerializedWorkerPoolEventMessagesByKind = {
    readonly prepareResources: Extract<WorkerPoolMessage, { readonly kind: 'prepare-resource-artifacts'; }>;
    readonly event: Extract<WorkerPoolMessage, { readonly kind: 'event'; }>;
    readonly timing: Extract<WorkerPoolMessage, { readonly kind: 'timing'; }>;
    readonly attemptCompleted: Extract<WorkerPoolMessage, { readonly kind: 'attempt-completed'; }>;
    readonly attemptStarted: Extract<WorkerPoolMessage, { readonly kind: 'attempt-started'; }>;
    readonly taskMessagesCompleted: Extract<WorkerPoolMessage, { readonly kind: 'task-messages-completed'; }>;
};
type SerializedWorkerPoolEventMessage =
    SerializedWorkerPoolEventMessagesByKind[keyof SerializedWorkerPoolEventMessagesByKind];

export type SerializedWorkerPoolMessage = SerializedWorkerPoolEventMessage | {
    readonly capturedAtMicroseconds: number;
    readonly chunkBase64: string;
    readonly kind: 'output';
    readonly stream: 'stderr' | 'stdout';
};

export type WorkerPoolHostCommand = {
    readonly kind: 'abort-task';
    readonly taskId: string;
} | {
    readonly kind: 'configure';
    readonly options: WorkerPoolCreationOptions;
} | {
    readonly kind: 'destroy';
} | {
    readonly kind: 'finish-process-usage-tracking';
} | {
    readonly kind: 'run-task';
    readonly task: WorkerPoolTaskWithoutPort;
    readonly taskId: string;
} | {
    readonly kind: 'start-process-usage-tracking';
    readonly samplingIntervalMilliseconds: number;
} | { readonly kind: 'task-reply'; readonly taskId: string; readonly reply: WorkerPoolPreparationReply; };

export type WorkerPoolHostMessage = {
    readonly error: RunnerError;
    readonly kind: 'runner-error';
} | {
    readonly kind: 'configured';
} | {
    readonly kind: 'destroyed';
} | {
    readonly kind: 'process-usage';
    readonly processUsage: RunProcessUsage;
} | {
    readonly kind: 'process-usage-sample';
    readonly sample: ProcessUsageSnapshot;
} | {
    readonly kind: 'task-error';
    readonly error: SerializedError;
    readonly taskId: string;
} | {
    readonly kind: 'task-message';
    readonly message: SerializedWorkerPoolMessage;
    readonly taskId: string;
} | {
    readonly kind: 'task-result';
    readonly result: unknown;
    readonly taskId: string;
};

function readStringProperty(value: unknown, property: string): string | null {
    if (value === null || typeof value !== 'object' || types.isProxy(value)) {
        return null;
    }

    const propertyValue: unknown = Object.getOwnPropertyDescriptor(value, property)?.value;

    return typeof propertyValue === 'string' ? boundDiagnosticText(propertyValue) : null;
}

export function serializeError(error: unknown): SerializedError {
    const native = readDiagnosticError(error);
    const message = native?.message ?? (typeof error === 'string' ? error : 'Worker threw a non-error value.');
    const stack = native?.stack;
    return {
        code: readStringProperty(error, 'code'),
        message: boundDiagnosticText(message),
        name: boundDiagnosticText(native?.name ?? 'Error'),
        permission: readStringProperty(error, 'permission'),
        resource: readStringProperty(error, 'resource'),
        stack: typeof stack === 'string' ? boundDiagnosticText(stack) : native === null ? null : '[serialization omitted: stack-accessor]'
    };
}

export function deserializeError(error: SerializedError): Error {
    const deserializedError = new Error(error.message);

    Object.defineProperties(deserializedError, {
        name: {
            value: error.name
        },
        code: {
            value: error.code
        },
        permission: {
            value: error.permission
        },
        resource: {
            value: error.resource
        },
        stack: {
            value: error.stack ?? deserializedError.stack
        }
    });

    return deserializedError;
}

export function serializeWorkerPoolMessage(message: WorkerPoolMessage): SerializedWorkerPoolMessage {
    if (message.kind !== 'output') {
        return message;
    }

    return {
        capturedAtMicroseconds: message.capturedAtMicroseconds,
        chunkBase64: Buffer.from(message.chunk).toString('base64'),
        kind: 'output',
        stream: message.stream
    };
}

export function deserializeWorkerPoolMessage(message: SerializedWorkerPoolMessage): WorkerPoolMessage {
    if (message.kind !== 'output') {
        return message;
    }

    return {
        capturedAtMicroseconds: message.capturedAtMicroseconds,
        chunk: Buffer.from(message.chunkBase64, 'base64'),
        kind: 'output',
        stream: message.stream
    };
}
