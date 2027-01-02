import { createClock } from '@enormora/clock';
import { createExecutionGlobalErrorObserver } from '../engine/execution-global-error-observer.ts';
import type { RunnerError, RunProcessUsageTracker } from '../packages/engine/engine.entry-point.ts';
import { createHostedLateAssertionDelivery, readHostCommand } from './worker-pool-host-endpoint.ts';
import { createChildProcessOutbox } from './child-process-outbox.ts';
import {
    createNodeProcessUsageTracker
} from './process-usage.ts';
import {
    createTinypoolWorkerPool,
    workerPoolEntryPoint
} from './worker-pool-creation.ts';
import type { TinypoolInstance } from './tinypool-node-compatibility.ts';
import {
    serializeError,
    serializeWorkerPoolMessage,
    type WorkerPoolHostCommand,
    workerPoolHostCorrelationId,
    type WorkerPoolHostMessage
} from './worker-pool-host-protocol.ts';
import {
    createWorkerPoolMessageChannel,
    type WorkerPoolMessage,
    type WorkerPoolMessageChannel,
    type WorkerPoolTask
} from './worker-pool-protocol.ts';

type ActiveHostTask = {
    readonly channel: WorkerPoolMessageChannel;
    readonly controller: AbortController;
};

type StoredValue<Value> = {
    readonly read: () => Value;
    readonly write: (value: Value) => void;
};

type ActiveHostTasks = {
    readonly delete: (taskId: string) => boolean;
    readonly get: (taskId: string) => ActiveHostTask | undefined;
    readonly set: (taskId: string, task: ActiveHostTask) => void;
    readonly values: () => IterableIterator<ActiveHostTask>;
};

type WorkerPoolHostState = {
    readonly activeTasks: ActiveHostTasks;
    readonly commandHandling: StoredValue<Promise<void> | null>;
    readonly pool: StoredValue<TinypoolInstance | null>;
    readonly processUsageTracker: StoredValue<RunProcessUsageTracker | null>;
};

type TaskWithHostPort = {
    readonly channel: WorkerPoolMessageChannel;
    readonly controller: AbortController;
    readonly task: WorkerPoolTask;
};

const outbox = createChildProcessOutbox(workerPoolHostCorrelationId, {
    disconnect: process.disconnect?.bind(process) ?? null,
    send: process.send?.bind(process) ?? null
});
const globalErrorObserver = createExecutionGlobalErrorObserver('worker-pool-host');

function createStoredValue<Value>(initialValue: Value): StoredValue<Value> {
    let currentValue = initialValue;

    return {
        read() {
            return currentValue;
        },
        write(value) {
            currentValue = value;
        }
    };
}

function createActiveHostTasks(): ActiveHostTasks {
    const tasks = new Map<string, ActiveHostTask>();

    return {
        delete(taskId) {
            return tasks.delete(taskId);
        },
        get(taskId) {
            return tasks.get(taskId);
        },
        set(taskId, task) {
            tasks.set(taskId, task);
        },
        values() {
            return tasks.values();
        }
    };
}

const state: WorkerPoolHostState = {
    activeTasks: createActiveHostTasks(),
    commandHandling: createStoredValue<Promise<void> | null>(null),
    pool: createStoredValue<TinypoolInstance | null>(null),
    processUsageTracker: createStoredValue<RunProcessUsageTracker | null>(null)
};
const fatalShutdownStarted = createStoredValue(false);

function send(message: WorkerPoolHostMessage): void {
    outbox.send(message);
}

const lateAssertionDelivery = createHostedLateAssertionDelivery(send);

function portTransferList(
    port: Readonly<WorkerPoolMessageChannel['port']>
): readonly WorkerPoolMessageChannel['port'][] {
    return [ port ];
}

function configuredPool(hostState: WorkerPoolHostState): TinypoolInstance {
    const pool = hostState.pool.read();

    if (pool === null) {
        throw new Error('Hosted worker pool was not configured.');
    }

    return pool;
}

function configure(
    command: Extract<WorkerPoolHostCommand, { readonly kind: 'configure'; }>
): void {
    state.pool.write(createTinypoolWorkerPool({
        ...command.options,
        filename: workerPoolEntryPoint
    }));
    send({ kind: 'configured' });
}

function forwardTaskMessage(taskId: string, message: WorkerPoolMessage): void {
    send({
        kind: 'task-message',
        message: serializeWorkerPoolMessage(message),
        taskId
    });
}

function taskWithHostPort(
    command: Extract<WorkerPoolHostCommand, { readonly kind: 'run-task'; }>
): TaskWithHostPort {
    const controller = new AbortController();
    const channel = createWorkerPoolMessageChannel(function receiveTaskMessage(message: WorkerPoolMessage) {
        forwardTaskMessage(command.taskId, message);
    });
    state.activeTasks.set(command.taskId, { channel, controller });

    return {
        channel,
        controller,
        task: {
            ...command.task,
            port: channel.port
        }
    };
}

async function runTask(command: Extract<WorkerPoolHostCommand, { readonly kind: 'run-task'; }>): Promise<void> {
    if (command.task.kind === 'run') {
        lateAssertionDelivery.observe(command.task.lifecycle.token);
    }
    const task = taskWithHostPort(command);

    try {
        const result = await configuredPool(state).run(task.task, {
            name: 'runTask',
            signal: task.controller.signal,
            transferList: portTransferList(task.channel.port)
        });

        await task.channel.messagesCompleted;

        send({
            kind: 'task-result',
            result,
            taskId: command.taskId
        });
    } catch (error: unknown) {
        send({
            error: serializeError(error),
            kind: 'task-error',
            taskId: command.taskId
        });
    } finally {
        task.channel.close();
        state.activeTasks.delete(command.taskId);
    }
}

function abortTask(command: Extract<WorkerPoolHostCommand, { readonly kind: 'abort-task'; }>): void {
    state.activeTasks.get(command.taskId)?.controller.abort();
}

function startProcessUsageTracking(
    command: Extract<WorkerPoolHostCommand, { readonly kind: 'start-process-usage-tracking'; }>
): void {
    state.processUsageTracker.write(createNodeProcessUsageTracker(createClock(), {
        samplingIntervalMilliseconds: command.samplingIntervalMilliseconds
    }));
    state.processUsageTracker.read()?.start(function sendSample(sample) {
        send({ kind: 'process-usage-sample', sample });
    });
}

function finishProcessUsageTracking(): void {
    const processUsageTracker = state.processUsageTracker.read();

    if (processUsageTracker === null) {
        return;
    }

    send({
        kind: 'process-usage',
        processUsage: processUsageTracker.finish()
    });
    state.processUsageTracker.write(null);
}

async function destroy(): Promise<void> {
    const poolToDestroy = state.pool.read();

    state.pool.write(null);
    finishProcessUsageTracking();
    await poolToDestroy?.destroy();
    await lateAssertionDelivery.close();
    globalErrorObserver.stop();
    send({ kind: 'destroyed' });
    await outbox.disconnect();
}

function abortActiveTasks(): void {
    for (const task of state.activeTasks.values()) {
        task.controller.abort();
    }
}

function handleFatalHostError(
    error: RunnerError
): void {
    if (fatalShutdownStarted.read()) {
        return;
    }

    fatalShutdownStarted.write(true);
    send({ error, kind: 'runner-error' });
    abortActiveTasks();
    state.commandHandling.write(destroy());
}

async function runTaskWithPoolErrors(
    command: Extract<WorkerPoolHostCommand, { readonly kind: 'run-task'; }>
): Promise<void> {
    await runTask(command);
    const poolErrors = state.pool.read()?.takeHostRunnerErrors?.() ?? [];
    poolErrors.forEach(handleFatalHostError);
}

function handleLifecycleCommand(command: Exclude<WorkerPoolHostCommand, { readonly kind: 'task-reply'; }>): void {
    if (command.kind === 'configure') {
        configure(command);
    } else if (command.kind === 'run-task') {
        state.commandHandling.write(runTaskWithPoolErrors(command));
    } else if (command.kind === 'abort-task') {
        abortTask(command);
    } else if (command.kind === 'start-process-usage-tracking') {
        startProcessUsageTracking(command);
    } else if (command.kind === 'finish-process-usage-tracking') {
        finishProcessUsageTracking();
    } else {
        state.commandHandling.write(destroy());
    }
}

function handleCommand(command: WorkerPoolHostCommand): void {
    if (command.kind === 'task-reply') {
        state.activeTasks.get(command.taskId)?.channel.reply(command.reply);
    } else {
        handleLifecycleCommand(command);
    }
}

function receiveValidatedCommand(message: unknown): void {
    const command = readHostCommand(message);
    if (command === null) {
        return;
    }
    if (command.kind === 'configure' && state.pool.read() !== null) {
        throw new Error('Hosted worker pool was already configured.');
    }
    if (command.kind === 'run-task' && state.activeTasks.get(command.taskId) !== undefined) {
        throw new Error('Hosted worker-pool task is already active.');
    }
    handleCommand(command);
}
function reportHostFailure(error: unknown, fallback: string): void {
    handleFatalHostError({
        attributedTo: null,
        attributedToAttempt: null,
        attributedToWork: null,
        cause: error,
        diagnostics: [],
        message: error instanceof Error ? error.message : fallback,
        subtype: 'crash'
    });
}

async function observeHostLifetime(handling: Promise<void>): Promise<void> {
    try {
        await handling;
    } catch (error: unknown) {
        reportHostFailure(error, 'Worker-pool host failed.');
    }
}

export function startWorkerPoolHost(): void {
    globalErrorObserver.onFatalError(handleFatalHostError);
    const handling = globalErrorObserver.runBoundary(async function runObservedHostProcess() {
        process.on('message', function receiveHostCommand(message: unknown) {
            try {
                receiveValidatedCommand(message);
            } catch (error: unknown) {
                reportHostFailure(error, 'Invalid worker-pool host command.');
            }
        });

        await new Promise<void>(function keepHostBoundaryOpen(resolve) {
            process.once('disconnect', resolve);
        });
    });
    state.commandHandling.write(observeHostLifetime(handling));
}
