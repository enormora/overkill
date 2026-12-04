import { enableHostedWorkerCompileCache } from './node-compile-cache.ts';
import { readProcessEnvironment } from './node-host-readers.ts';

export async function runWorkerPoolHostRole(): Promise<void> {
    await enableHostedWorkerCompileCache(readProcessEnvironment(process));
    await import('./worker-pool-host.entry-point.ts');
}
