import { ambientValue } from '../platform/platform.ts';
import type {
    ComposedResourceSession,
    LifecycleMessages,
    ResourceWrapperStep
} from './resource-lifecycle-composition.ts';

export type ManagedResourceLifecycle = {
    readonly acquireComposedResources: (
        steps: readonly ResourceWrapperStep[],
        signal: AbortSignal,
        messages: LifecycleMessages
    ) => Promise<ComposedResourceSession>;
};

const activeLifecycle = ambientValue<ManagedResourceLifecycle | null>(
    Symbol('managed resource lifecycle'),
    'attempt'
);

export function activeManagedLifecycle(): ManagedResourceLifecycle | null {
    return activeLifecycle.read() ?? null;
}

export async function runWithManagedLifecycle<Value>(
    lifecycle: ManagedResourceLifecycle | null,
    run: () => Promise<Value>
): Promise<Value> {
    return await activeLifecycle.runWith(lifecycle, run);
}
