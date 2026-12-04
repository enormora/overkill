import { withRunnerInfrastructure } from '../execution-ownership.ts';
import type { createResourceLifecycleRuntimePolicy } from './resource-lifecycle.ts';

export type ResourceRuntimePolicyTiming = Parameters<typeof createResourceLifecycleRuntimePolicy>[1];

export async function loadResourceRuntimePolicy(): Promise<typeof createResourceLifecycleRuntimePolicy> {
    const lifecycle = await withRunnerInfrastructure(async function loadLifecycle() {
        return await import('./resource-lifecycle.ts');
    });
    return lifecycle.createResourceLifecycleRuntimePolicy;
}
