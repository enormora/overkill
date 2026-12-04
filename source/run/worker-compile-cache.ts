import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdtempDisposable } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readProcessEnvironment } from './node-host-readers.ts';
import { preparePrivateCompileCacheDirectory } from './node-compile-cache.ts';
import type { WorkerStartupModules } from './worker-startup-modules.ts';

export type WorkerCompileCacheAccess = {
    readonly directory: string;
    readonly mode: 'read-only' | 'seed';
    readonly startup: WorkerStartupModules | 'capture' | null;
};

type CacheTask = 'collect' | 'run';

export type WorkerCompileCache = {
    readonly dispose: () => Promise<void>;
    readonly seedTask: CacheTask;
    readonly claim: (task: CacheTask) => Promise<WorkerCompileCacheAccess | null>;
    readonly seedCompleted: (startup: WorkerStartupModules | null) => void;
    readonly seedFailed: () => void;
};

async function createDirectory(lifetime: AsyncDisposableStack, reuseDirectory: boolean): Promise<string | null> {
    if (reuseDirectory) {
        const reusable = await preparePrivateCompileCacheDirectory(
            'overkill-fresh-worker-compile-cache',
            readProcessEnvironment(process)
        );
        if (reusable !== null) {
            return reusable;
        }
    }
    try {
        return lifetime.use(await mkdtempDisposable(join(tmpdir(), 'overkill-worker-compile-cache-'))).path;
    } catch {
        return null;
    }
}

export function canShareStartupModules(): boolean {
    const { NODE_OPTIONS: nodeOptions } = readProcessEnvironment(process);
    const hasModulePreload = process.execArgv.some(function preloads(argument) {
        return /^(?:--(?:import|require|(?:experimental-)?loader)(?:=|$)|-r)/u.test(argument);
    });
    const startupOptions = nodeOptions?.trim() ?? '';
    return !hasModulePreload &&
        (startupOptions === '' || /^--permission-audit\s+--allow-inspector$/u.test(startupOptions));
}

export function createWorkerCompileCache(seedTask: CacheTask): WorkerCompileCache {
    const captureStartup = canShareStartupModules() ? 'capture' : null;
    const lifetime = new AsyncDisposableStack();
    const reuseDirectory = seedTask === 'collect' && captureStartup === 'capture';
    let directory: Promise<string | null> | null = null;
    const seeded = new Set<CacheTask>();
    let seeding: CacheTask | null = null;
    let startupModules: WorkerStartupModules | null = null;

    function claimReadOnly(path: string, startup: WorkerStartupModules | null): WorkerCompileCacheAccess | null {
        return seeding !== null && startup === null ? null : { directory: path, mode: 'read-only', startup };
    }

    function claimDirectory(path: string | null, task: CacheTask): WorkerCompileCacheAccess | null {
        if (path === null) {
            return null;
        }
        const startup = task === 'run' ? startupModules : null;
        if (seeding !== null || seeded.has(task)) {
            return claimReadOnly(path, startup);
        }
        seeding = task;
        return { directory: path, mode: 'seed', startup: startup ?? captureStartup };
    }

    return {
        seedTask,
        async claim(task) {
            if (task !== seedTask && task !== 'run') {
                return null;
            }
            directory = directory ?? createDirectory(lifetime, reuseDirectory);
            return claimDirectory(await directory, task);
        },
        seedCompleted(startup) {
            if (seeding !== null) {
                if (startup !== null) {
                    startupModules = startup;
                }
                seeded.add(seeding);
                seeding = null;
            }
        },
        seedFailed() {
            seeding = null;
        },
        async dispose() {
            await directory;
            await lifetime.disposeAsync();
        }
    };
}

const runs = new AsyncLocalStorage<WorkerCompileCache>();

export function currentWorkerCompileCache(): WorkerCompileCache | null {
    return runs.getStore() ?? null;
}

export async function withWorkerCompileCache<Result>(
    seedTask: CacheTask,
    run: () => Promise<Result>
): Promise<Result> {
    const cache = createWorkerCompileCache(seedTask);
    try {
        return await runs.run(cache, run);
    } finally {
        await cache.dispose();
    }
}
