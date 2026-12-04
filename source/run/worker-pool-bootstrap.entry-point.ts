import { createStoredValue } from '../stored-value.ts';
import {
    enableNodeCompileCache,
    flushNodeCompileCache,
    nodeCompileCacheDisabled,
    nodeCompileCacheFailed
} from './node-compile-cache.ts';
import { readProcessEnvironment } from './node-host-readers.ts';
import type { WorkerStartupModules } from './worker-startup-modules.ts';
import type { WorkerCompileCacheAccess } from './worker-compile-cache.ts';
import type { WorkerPoolCollection, WorkerPoolCommand, WorkerTask } from './worker-pool-protocol.ts';
import type { runTask as executeWorkerTask } from './worker-pool-worker.ts';

export const workerPoolEntryPointUrl = import.meta.url;

async function loadWorkerTask(): Promise<typeof executeWorkerTask> {
    const { runTask: execute } = await import('./worker-pool-worker.ts');
    return execute;
}

async function loadWorkerExecution(): Promise<typeof executeWorkerTask> {
    const { loadRuntimeCaseExecution } = await import('../engine/family-execution.ts');
    const execute = await loadWorkerTask();
    await loadRuntimeCaseExecution();
    return execute;
}

const isPackagedWorker = import.meta.url.endsWith('.js');
const packagedRuntime = createStoredValue<Promise<typeof executeWorkerTask | null> | null>(null);

function supportsPackagedRuntime(command: WorkerPoolCommand): boolean {
    return command.testFamily === 'integration' && command.engine.kind === 'default' && command.family === null &&
        command.snapshots === null && command.replay === null;
}

function hasWorkerCommand(task: WorkerTask): task is Extract<WorkerTask, { readonly command: WorkerPoolCommand; }> {
    return Object.hasOwn(task, 'command');
}

async function startPackagedRuntime(task: WorkerTask): Promise<typeof executeWorkerTask | null> {
    if (!hasWorkerCommand(task) || !supportsPackagedRuntime(task.command)) {
        return null;
    }
    const { loadPackagedWorkerRuntime } = await import('./packaged-worker-runtime.ts');
    return await loadPackagedWorkerRuntime(task.command.cwd);
}

async function selectPackagedRuntime(task: WorkerTask): Promise<typeof executeWorkerTask | null> {
    const current = packagedRuntime.read();
    if (current !== null) {
        return await current;
    }
    const started = startPackagedRuntime(task);
    packagedRuntime.write(started);
    return await started;
}

async function loadStandardWorker(task: WorkerTask): Promise<typeof executeWorkerTask> {
    return await (task.kind === 'collect' ? loadWorkerTask() : loadWorkerExecution());
}

export async function runTask(task: WorkerTask): ReturnType<typeof executeWorkerTask> {
    if (isPackagedWorker) {
        const execute = await selectPackagedRuntime(task);
        if (execute !== null) {
            return await execute(task);
        }
    }
    const execute = await loadStandardWorker(task);
    return await execute(task);
}

type CachedWorkerTask = {
    readonly task: WorkerTask;
    readonly cache: WorkerCompileCacheAccess;
};

type WorkerCacheSeed = {
    readonly result: Awaited<ReturnType<typeof executeWorkerTask>>;
    readonly startup: WorkerStartupModules | null;
};

async function prepareFreshWorkerStartup(startup: WorkerStartupModules): Promise<WorkerStartupModules> {
    const { prepareSharedWorkerStartup } = await import('./worker-startup-transform.ts');
    return await prepareSharedWorkerStartup(startup);
}

function isWorkerPoolCollection(result: WorkerCacheSeed['result']): result is WorkerPoolCollection {
    return Object.hasOwn(result, 'collectedPlan');
}

function canStripWorkerStartup(command: WorkerPoolCommand): boolean {
    return command.workerLifecycle === 'fresh-worker-per-unit' &&
        readProcessEnvironment(process).NODE_V8_COVERAGE === undefined;
}

function shouldStripSharedStartup(
    canPrepareStartup: boolean,
    command: WorkerPoolCommand,
    result: WorkerCacheSeed['result']
): boolean {
    return canPrepareStartup && isWorkerPoolCollection(result) && result.collectedPlan.defined > 1 &&
        canStripWorkerStartup(command);
}

async function captureWorkerStartup(task: WorkerTask, canPrepareStartup: boolean): Promise<WorkerCacheSeed> {
    const { collectSdkStartupModules, collectStartupModules } = await import('./worker-startup-modules.ts');
    const { loaded, startup } = await collectStartupModules(loadWorkerExecution);
    if (startup === null || task.kind !== 'collect') {
        return { result: await loaded(task), startup };
    }
    const collected = await collectSdkStartupModules(startup, async function collectTestModules() {
        return await loaded(task);
    });
    const sharedStartup = shouldStripSharedStartup(canPrepareStartup, task.command, collected.loaded)
        ? await prepareFreshWorkerStartup(collected.startup)
        : collected.startup;
    return { result: collected.loaded, startup: sharedStartup };
}

async function runCachedStandardTask(
    input: CachedWorkerTask,
    canPrepareStartup: boolean
): Promise<WorkerCacheSeed> {
    const { task, cache } = input;
    if (cache.startup === null) {
        const execute = await loadStandardWorker(task);
        return { result: await execute(task), startup: null };
    }
    if (cache.startup === 'capture') {
        return await captureWorkerStartup(task, canPrepareStartup);
    }
    const { loadStartupModules, withSdkStartupModules } = await import('./worker-startup-modules.ts');
    const execute = await loadStartupModules(cache.startup, loadWorkerExecution);
    const result = await withSdkStartupModules(cache.startup, async function executeWithSdkArchive() {
        return await execute(task);
    });
    return { result, startup: null };
}

async function runCachedTask(input: CachedWorkerTask, canPrepareStartup: boolean): Promise<WorkerCacheSeed> {
    if (isPackagedWorker) {
        const execute = await selectPackagedRuntime(input.task);
        if (execute !== null) {
            return { result: await execute(input.task), startup: null };
        }
    }
    return await runCachedStandardTask(input, canPrepareStartup);
}

function shouldStripDuringCollection(input: CachedWorkerTask, canPrepareStartup: boolean): boolean {
    if (!canPrepareStartup || input.task.kind !== 'collect' || !canStripWorkerStartup(input.task.command)) {
        return false;
    }
    return process.execArgv.includes('--permission-audit') ||
        readProcessEnvironment(process).NODE_OPTIONS?.includes('--permission-audit') === true;
}

async function seedWorkerCompileCache(
    input: CachedWorkerTask,
    status: ReturnType<typeof enableNodeCompileCache>['status'],
    canPrepareStartup: boolean
): Promise<WorkerCacheSeed> {
    if (status === nodeCompileCacheFailed && shouldStripDuringCollection(input, canPrepareStartup)) {
        const { withStrippedWorkerStartupSources } = await import('./worker-startup-transform.ts');
        return await withStrippedWorkerStartupSources(async function captureStrippedStartup() {
            return await runCachedTask(input, canPrepareStartup);
        });
    }
    return await runCachedTask(input, canPrepareStartup);
}

export async function runWithCompileCache(
    input: CachedWorkerTask
): Promise<WorkerCacheSeed | WorkerCacheSeed['result']> {
    const { cache } = input;
    const { status } = enableNodeCompileCache(cache.directory, cache.mode === 'read-only');
    const canPrepareStartup = status !== nodeCompileCacheDisabled && cache.startup === 'capture';
    if (cache.mode === 'read-only') {
        const { result } = await runCachedTask(input, canPrepareStartup);
        return result;
    }
    try {
        return await seedWorkerCompileCache(input, status, canPrepareStartup);
    } finally {
        flushNodeCompileCache();
    }
}
