import { EventEmitter } from 'node:events';
import { observeWorkerPoolLifetime } from '../run/worker-pool-creation.ts';
import type { TinypoolInstance } from '../run/tinypool-node-compatibility.ts';

type ObservedWorkerShutdown = { readonly finished: Promise<void>; readonly settled: () => boolean; };
function startShutdown(pool: TinypoolInstance): ObservedWorkerShutdown {
    let settled = false;
    const finish = async function (): Promise<void> {
        await pool.destroy();
        settled = true;
    };
    return {
        finished: finish(),
        settled() {
            return settled;
        }
    };
}
type SimulatedWorker = EventEmitter & { readonly threadId: number; };
export function simulateWorker(threadId: number): SimulatedWorker {
    return Object.assign(new EventEmitter(), { threadId });
}
type WorkerPoolShutdownFixture = {
    readonly pool: TinypoolInstance;
    readonly workers: readonly SimulatedWorker[];
    readonly calls: readonly string[];
    readonly startShutdown: () => ObservedWorkerShutdown;
    readonly addWorker: () => SimulatedWorker;
    readonly endedWorkers: readonly number[];
};
export function workerPoolShutdown(
    runFailure: Error | null,
    destroyFailure: Error | null,
    dispatchedWorker: SimulatedWorker | null
): WorkerPoolShutdownFixture {
    const workers: SimulatedWorker[] = [];
    const calls: string[] = [];
    const endedWorkers: number[] = [];
    const original: TinypoolInstance = {
        options: { isolateWorkers: true, maxThreads: 2 },
        get threads() {
            return workers;
        },
        async run(task, options) {
            calls.push(`run:${String(task)}:${options.name}`);
            if (dispatchedWorker !== null) {
                workers.push(dispatchedWorker);
                await Promise.resolve();
                workers.pop();
            }
            if (runFailure !== null) {
                throw runFailure;
            }
            return task;
        },
        async destroy() {
            calls.push('destroy');
            if (destroyFailure !== null) {
                throw destroyFailure;
            }
        }
    };
    const pool = observeWorkerPoolLifetime(original, {
        close() {
            return undefined;
        },
        endWorker(worker) {
            endedWorkers.push(worker);
        },
        takeErrors() {
            return [];
        }
    });
    return {
        pool,
        startShutdown() {
            return startShutdown(pool);
        },
        workers,
        calls,
        endedWorkers,
        addWorker() {
            const worker = simulateWorker(workers.length + 1);
            workers.push(worker);
            return worker;
        }
    };
}
