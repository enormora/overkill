import { AsyncLocalStorage } from 'node:async_hooks';
import { ChildProcess } from 'node:child_process';
import { channel } from 'node:diagnostics_channel';
import type { Clock } from '@enormora/clock';
import { z } from 'zod/v4';
import { observingInfrastructure } from '../execution-ownership.ts';
import type { LeftoverChildProcess } from './child-process-leak.ts';
import { clearSupervisionTimeout, scheduleSupervisionTimeout } from './supervision-timeout.ts';

export type StartedChildProcess = {
    readonly exitCode: number | null;
    readonly kill: (signal: 'SIGKILL') => unknown;
    readonly off: (event: 'error' | 'exit', listener: () => void) => unknown;
    readonly once: (event: 'error' | 'exit', listener: () => void) => unknown;
    readonly pid?: number | undefined;
    readonly ref: () => void;
    readonly signalCode: string | null;
    readonly spawnargs: readonly string[];
    readonly unref: () => void;
};
type ChildProcessOwner = {
    readonly childProcesses: ReadonlySet<StartedChildProcess>;
};
type LeftoverTerminationDependencies = {
    readonly readActiveResourceTypes: () => readonly string[];
    readonly wallClock: Clock;
};

const terminationMilliseconds = 1000;
const maximumCommandLength = 200;
const processChannel = channel('child_process');
const processEvent = z.object({ process: z.instanceof(ChildProcess) });
const childProcessOwner = new AsyncLocalStorage<Set<StartedChildProcess>>();

function adoptChildProcesses(children: Iterable<StartedChildProcess>): void {
    const owned = childProcessOwner.getStore();
    for (const child of children) {
        owned?.add(child);
    }
}

export function recordStartedChildProcess(child: StartedChildProcess): void {
    if (!observingInfrastructure()) {
        adoptChildProcesses([ child ]);
    }
}

export async function ownChildProcesses<Value>(
    start: () => Promise<Value>
): Promise<ChildProcessOwner & { readonly value: Value; }> {
    const childProcesses = new Set<StartedChildProcess>();
    try {
        return { childProcesses, value: await childProcessOwner.run(childProcesses, start) };
    } catch (error: unknown) {
        adoptChildProcesses(childProcesses);
        throw error;
    }
}

export function releaseChildProcesses(owner: ChildProcessOwner): void {
    adoptChildProcesses(owner.childProcesses);
}

const observers = new Set<symbol>();
function recordProcessEvent(message: unknown): void {
    const event = processEvent.safeParse(message);
    if (event.success) {
        recordStartedChildProcess(event.data.process);
    }
}

export function observeStartedChildProcesses(): () => void {
    const observer = Symbol('child process observer');
    if (observers.size === 0) {
        processChannel.subscribe(recordProcessEvent);
    }
    observers.add(observer);
    return function stopObserving() {
        if (observers.delete(observer) && observers.size === 0) {
            processChannel.unsubscribe(recordProcessEvent);
        }
    };
}

function isRunning(child: StartedChildProcess): boolean {
    return child.pid !== undefined && child.exitCode === null && child.signalCode === null;
}

function activeProcessCount(readActiveResourceTypes: () => readonly string[]): number {
    return readActiveResourceTypes()
        .filter(function isProcess(type) {
            return type === 'ProcessWrap';
        })
        .length;
}

function keepsWorkerAlive(
    child: StartedChildProcess,
    readActiveResourceTypes: () => readonly string[]
): boolean {
    const referenced = activeProcessCount(readActiveResourceTypes);
    child.unref();
    if (activeProcessCount(readActiveResourceTypes) === referenced) {
        return false;
    }
    child.ref();
    return true;
}

type TerminationObservation = {
    readonly ended: Promise<boolean>;
    readonly stop: () => void;
};

function observeTermination(child: StartedChildProcess, wallClock: Clock): TerminationObservation {
    const { promise, resolve } = Promise.withResolvers<boolean>();
    function confirmExit(): void {
        resolve(true);
    }
    function reportFailure(): void {
        resolve(false);
    }
    child.once('exit', confirmExit);
    child.once('error', reportFailure);
    const timer = scheduleSupervisionTimeout(wallClock, reportFailure, terminationMilliseconds);
    return {
        ended: promise,
        stop() {
            clearSupervisionTimeout(wallClock, timer);
            child.off('exit', confirmExit);
            child.off('error', reportFailure);
        }
    };
}

async function terminateChildProcess(child: StartedChildProcess, wallClock: Clock): Promise<boolean> {
    const observation = observeTermination(child, wallClock);
    try {
        child.kill('SIGKILL');
        return await observation.ended;
    } finally {
        observation.stop();
    }
}

export async function terminateLeftoverChildProcesses(
    dependencies: LeftoverTerminationDependencies
): Promise<readonly LeftoverChildProcess[]> {
    const owned = childProcessOwner.getStore();
    const started = Array.from(owned ?? []);
    owned?.clear();
    const leftovers = started.filter(function isLeftover(child) {
        return isRunning(child) && keepsWorkerAlive(child, dependencies.readActiveResourceTypes);
    });
    return await Promise.all(leftovers.map(async function terminateLeftover(child) {
        return {
            command: child.spawnargs.join(' ').slice(0, maximumCommandLength),
            pid: child.pid ?? 0,
            terminated: await terminateChildProcess(child, dependencies.wallClock)
        };
    }));
}
