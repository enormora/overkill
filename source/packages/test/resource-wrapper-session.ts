import {
    assertPerCaseResourceGraph,
    startResources,
    type AnyResourceDefinition,
    type ResourceMap,
    type RuntimeGraph
} from '../resources/resource-composition.entry-point.ts';
import {
    combinedResourceEntries,
    composedResourceSession,
    directResourceEntries,
    resourceMapFromEntries,
    stepRuntimeGraphs,
    type ComposedResourceSession,
    type LifecycleMessages,
    type ResourceWrapperStep,
    resourceWrapperErrorFromUnknown
} from '../run/resource-lifecycle.entry-point.ts';

export async function acquireUnmanagedComposedResources(
    steps: readonly ResourceWrapperStep[],
    signal: AbortSignal,
    messages: LifecycleMessages
): Promise<ComposedResourceSession> {
    try {
        const directResources = resourceMapFromEntries(directResourceEntries(steps));
        const runtimes = stepRuntimeGraphs(steps);
        const combinedResources = combinedResourceEntries(steps);

        assertPerCaseResourceGraph(combinedResources);
        const session = await startResources({
            resources: combinedResources,
            signal
        });

        return composedResourceSession(directResources, runtimes, session);
    } catch (error: unknown) {
        throw resourceWrapperErrorFromUnknown(messages.acquisitionFailure, error);
    }
}

export function resourceWrapperStep(resource: AnyResourceDefinition): ResourceWrapperStep {
    return {
        kind: 'resources',
        resources: Object.freeze({ [resource.name]: resource })
    };
}

export function resourcesWrapperStep(resources: ResourceMap): ResourceWrapperStep {
    return { kind: 'resources', resources };
}

export function runtimeWrapperStep(runtime: RuntimeGraph): ResourceWrapperStep {
    return { kind: 'runtime', runtime };
}
