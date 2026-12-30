import { withRunnerInfrastructure } from '../../execution-ownership.ts';
import { activeManagedLifecycle } from '../../resources/managed-resource-lifecycle.ts';
import { resourceWrapperLifecycleError } from '../../resources/resource-wrapper-error.ts';
import type { ComposedResourceSession, LifecycleMessages } from '../../resources/resource-lifecycle-composition.ts';
import type { ResourceWrapperStep } from './resource-wrapper-data.ts';

export async function acquireComposedResources(
    steps: readonly ResourceWrapperStep[],
    signal: AbortSignal,
    messages: LifecycleMessages
): Promise<ComposedResourceSession> {
    const managedLifecycle = activeManagedLifecycle();
    if (managedLifecycle !== null) {
        return await managedLifecycle.acquireComposedResources(steps, signal, messages);
    }

    const { acquireUnmanagedComposedResources } = await withRunnerInfrastructure(async function loadResourceSession() {
        return await import('./resource-wrapper-session.ts');
    });
    return await acquireUnmanagedComposedResources(steps, signal, messages);
}

export async function disposeComposedResources(
    session: ComposedResourceSession,
    messages: LifecycleMessages
): Promise<void> {
    try {
        const controller = new AbortController();
        await session.disposeOnce({ signal: controller.signal });
    } catch (error: unknown) {
        throw resourceWrapperLifecycleError(messages.disposalFailure, error);
    }
}
