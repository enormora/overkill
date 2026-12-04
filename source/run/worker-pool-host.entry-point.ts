import { runWorkerPoolHost } from './worker-pool-host.ts';

runWorkerPoolHost().catch(function throwHostError(error: unknown) {
    throw error;
});
