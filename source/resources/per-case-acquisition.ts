import type { WorkId } from '../test-backbone/identity.ts';
import { runWithManagedLifecycle } from './managed-resource-lifecycle.ts';
import { assertPerCaseResourceGraph } from './resource-graph.ts';
import {
    combinedResourceEntries,
    composedResourceSession,
    directResourceEntries,
    resourceMapFromEntries,
    stepRuntimeGraphs,
    type ComposedResourceSession,
    type LifecycleMessages,
    type ResourceWrapperStep
} from './resource-lifecycle-composition.ts';
import { startWithoutImplementations } from './resource-session-start.ts';
import { createStartResources, type StartResources } from './resource-session.ts';
import { resourceWrapperErrorFromUnknown } from './resource-wrapper-error.ts';

export const startResources: StartResources = createStartResources(startWithoutImplementations);

type PerCaseAcquisition = {
    readonly messages: LifecycleMessages;
    readonly signal: AbortSignal;
    readonly steps: readonly ResourceWrapperStep[];
    readonly work: WorkId | null;
};

export async function acquirePerCaseResources(acquisition: PerCaseAcquisition): Promise<ComposedResourceSession> {
    const { messages, signal, steps, work } = acquisition;
    try {
        const resources = combinedResourceEntries(steps, work);
        assertPerCaseResourceGraph(resources);
        const session = await startResources({ resources, signal });
        const directResources = resourceMapFromEntries(directResourceEntries(steps));
        return composedResourceSession(directResources, stepRuntimeGraphs(steps), session, work);
    } catch (error: unknown) {
        throw resourceWrapperErrorFromUnknown(messages.acquisitionFailure, error);
    }
}

export async function runWithSelectedRuntimes<Value>(work: WorkId, run: () => Promise<Value>): Promise<Value> {
    return await runWithManagedLifecycle({
        async acquireComposedResources(steps, signal, messages) {
            return await acquirePerCaseResources({ messages, signal, steps, work });
        }
    }, run);
}
