import { enableHostedWorkerCompileCache } from './node-compile-cache.ts';
import { readProcessEnvironment } from './node-host-readers.ts';

export async function runWorkerPoolHostRole(): Promise<void> {
    await enableHostedWorkerCompileCache(readProcessEnvironment(process));
    if (import.meta.url.endsWith('.js')) {
        const { runPackagedWorkerHost } = await import('./packaged-worker-host-runtime.ts');
        if (await runPackagedWorkerHost(process.cwd())) {
            return;
        }
    }
    await import('./worker-pool-host.entry-point.ts');
}
