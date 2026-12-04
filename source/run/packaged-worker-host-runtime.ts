import { activatePackagedRuntime, canActivatePackagedRuntime } from './packaged-runtime-bytecode.ts';

const runtimeLocation = {
    archive: new URL('./worker-host-runtime-assets.txt', import.meta.url),
    root: new URL('./worker-host-runtime-assets/', import.meta.url),
    name: 'worker-host'
};

type WorkerHost = { readonly runWorkerPoolHost: () => Promise<void>; };

function isWorkerHost(value: unknown): value is WorkerHost {
    return typeof value === 'object' && value !== null && typeof Reflect.get(value, 'runWorkerPoolHost') === 'function';
}

async function loadWorkerHost(cwd: string, setup: DisposableStack): Promise<{ readonly exports: unknown; } | null> {
    try {
        return await activatePackagedRuntime(cwd, runtimeLocation, setup);
    } catch {
        return null;
    }
}

export async function runPackagedWorkerHost(cwd: string): Promise<boolean> {
    if (!canActivatePackagedRuntime()) {
        return false;
    }
    using setup = new DisposableStack();
    const runtime = await loadWorkerHost(cwd, setup);
    const host = runtime?.exports;
    if (!isWorkerHost(host)) {
        return false;
    }
    await host.runWorkerPoolHost();
    return true;
}
