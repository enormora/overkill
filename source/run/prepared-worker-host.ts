import { AsyncLocalStorage } from 'node:async_hooks';
import { isDeepStrictEqual } from 'node:util';
import type { Clock } from '@enormora/clock';
import { observeChildShutdown } from './child-process-shutdown.ts';
import type {
    WorkerPoolHostProcessStarter,
    WorkerPoolHostProcessStartOptions
} from './run-orchestrator-dependencies.ts';
import { kill, type SupervisedChildProcess } from './supervised-child-process.ts';

export type HostedWorkerStarter = {
    readonly start: WorkerPoolHostProcessStarter;
    readonly clock: Clock;
    readonly options: WorkerPoolHostProcessStartOptions;
};

type PreparedHost = {
    readonly claim: (requested: HostedWorkerStarter) => SupervisedChildProcess | null;
    readonly close: () => Promise<void>;
};

type HostPreparation = {
    readonly start: (input: HostedWorkerStarter) => SupervisedChildProcess;
    readonly close: () => Promise<void>;
};

const preparations = new AsyncLocalStorage<HostPreparation | null>();
const preparableNodeArguments = new Set([ '--no-warnings' ]);

function canPrepareHost(options: WorkerPoolHostProcessStartOptions): boolean {
    const { NODE_OPTIONS: nodeOptions, NODE_V8_COVERAGE: coverage } = options.environmentVariables;
    return (nodeOptions === undefined || nodeOptions.trim() === '') && coverage === undefined &&
        options.nodeArguments.every(function canPrepareWithArgument(argument) {
            return preparableNodeArguments.has(argument);
        });
}

function snapshotOptions(options: WorkerPoolHostProcessStartOptions): WorkerPoolHostProcessStartOptions {
    return {
        ...options,
        environmentVariables: { ...options.environmentVariables },
        nodeArguments: Array.from(options.nodeArguments)
    };
}

async function waitForUnusedHostShutdown(child: SupervisedChildProcess, clock: Clock): Promise<void> {
    return new Promise(function waitForShutdown(resolve) {
        observeChildShutdown(child, clock, function unusedHostTimedOut() {
            return undefined;
        }, resolve);
        try {
            kill(child);
        } catch {}
    });
}

function prepareHost(input: HostedWorkerStarter): PreparedHost {
    const options = snapshotOptions(input.options);
    const child = input.start(options);
    let available = true;
    let closed = false;
    function retire(): void {
        available = false;
    }
    child.on('error', retire);
    child.on('disconnect', retire);
    child.on('message', retire);
    child.on('close', function closePreparation() {
        retire();
        closed = true;
    });

    return {
        claim(requested) {
            if (
                !available || child.exitCode !== null || child.signalCode !== null ||
                input.start !== requested.start || !isDeepStrictEqual(options, snapshotOptions(requested.options))
            ) {
                return null;
            }
            retire();
            return child;
        },
        async close() {
            if (!closed) {
                await waitForUnusedHostShutdown(child, input.clock);
            }
        }
    };
}

function tryPrepareHost(input: HostedWorkerStarter): PreparedHost | null {
    if (!canPrepareHost(input.options)) {
        return null;
    }
    try {
        return prepareHost(input);
    } catch {
        return null;
    }
}

function createHostPreparation(): HostPreparation {
    let candidate: PreparedHost | null = null;
    let released: Promise<void> | null = null;
    let started = false;
    function takePreparedHost(input: HostedWorkerStarter): SupervisedChildProcess | null {
        const prepared = candidate;
        candidate = null;
        const child = prepared?.claim(input) ?? null;
        if (child === null && prepared !== null) {
            released = prepared.close();
        }
        return child;
    }

    return {
        start(input) {
            const prepared = takePreparedHost(input);
            if (prepared !== null) {
                return prepared;
            }
            const child = input.start(input.options);
            if (!started) {
                started = true;
                candidate = tryPrepareHost(input);
            }
            return child;
        },
        async close() {
            await Promise.all([ released, candidate?.close() ]);
        }
    };
}

export function startPreparedWorkerHost(input: HostedWorkerStarter): SupervisedChildProcess {
    return preparations.getStore()?.start(input) ?? input.start(input.options);
}

export async function withPreparedWorkerHost<Value>(enabled: boolean, operation: () => Promise<Value>): Promise<Value> {
    const preparation = enabled ? createHostPreparation() : null;
    try {
        return await preparations.run(preparation, operation);
    } finally {
        await preparation?.close();
    }
}
