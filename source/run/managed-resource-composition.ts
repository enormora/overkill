import type { AnyResourceDefinition } from '../resources/resources.ts';
import { createScopedResourceGraph, type ResourceGraph } from '../resources/resource-graph.ts';
import {
    combinedResourceEntries,
    composedResourceSession,
    directResourceEntries,
    resourceMapFromEntries,
    stepRuntimeGraphs,
    type ComposedResourceSession,
    type LifecycleMessages,
    type ResourceWrapperStep
} from '../resources/resource-lifecycle-composition.ts';
import { resourceWrapperErrorFromUnknown, resourceWrapperLifecycleError } from '../resources/resource-wrapper-error.ts';
import type { TestPlanCase } from './run-engine-primitives.ts';
import { currentLifecycleCase } from './resource-lifecycle-state.ts';
import { managedResourceSession } from './resource-lifecycle-managed-session.ts';
import { boundaryFor } from './resource-lifecycle-boundaries.ts';
import {
    awaitResourceAcquisitions,
    createManagedResourceAcquirer,
    managedResourceHandle,
    type ManagedLifecycleStores,
    type ManagedResourceAcquirer,
    type ResourceLifecycleStoreOptions
} from './resource-lifecycle-session-acquirer.ts';

type ManagedLifecycleContext = {
    readonly options: ResourceLifecycleStoreOptions;
    readonly stores: ManagedLifecycleStores;
};

type ManagedComposedResourcesRequest = ManagedLifecycleContext & {
    readonly messages: LifecycleMessages;
    readonly signal: AbortSignal;
    readonly steps: readonly ResourceWrapperStep[];
};

type ManagedResourceScopesRequest = ManagedLifecycleContext & {
    readonly boundaryKeys: ReadonlySet<string>;
    readonly scopes: ReadonlySet<string>;
    readonly signal: AbortSignal;
    readonly steps: readonly ResourceWrapperStep[];
    readonly testCase: TestPlanCase;
};

function currentRunningCase(): TestPlanCase {
    const testCase = currentLifecycleCase();

    if (testCase === null) {
        throw resourceWrapperLifecycleError('Resource lifecycle is not attached to a running test case.', null);
    }

    return testCase;
}

async function acquireTopLevelResources(
    acquirer: ManagedResourceAcquirer,
    graph: ResourceGraph,
    testCase: TestPlanCase,
    signal: AbortSignal
): Promise<void> {
    await awaitResourceAcquisitions(graph.topLevelEntries.map(async function acquireTopLevel([ , resource ]) {
        await acquirer.acquire(resource, testCase, signal);
    }));
}

async function managedResourceHandles(
    acquirer: ManagedResourceAcquirer,
    graph: ResourceGraph,
    testCase: TestPlanCase,
    signal: AbortSignal
): Promise<ReadonlyMap<AnyResourceDefinition, unknown>> {
    const descriptor = graph.order[0]?.descriptor;
    if (descriptor !== undefined && graph.order.length === 1) {
        const record = await acquirer.acquire(descriptor, testCase, signal);
        return new Map([ [ descriptor, managedResourceHandle(record, descriptor) ] ]);
    }

    const handles = new Map<AnyResourceDefinition, unknown>();

    await acquireTopLevelResources(acquirer, graph, testCase, signal);
    for (const node of graph.order) {
        const record = await acquirer.acquire(node.descriptor, testCase, signal);

        handles.set(node.descriptor, managedResourceHandle(record, node.descriptor));
    }

    return handles;
}

async function acquireComposedResourcesWithLifecycle(
    stores: ManagedLifecycleStores,
    options: ResourceLifecycleStoreOptions,
    steps: readonly ResourceWrapperStep[],
    signal: AbortSignal
): Promise<ComposedResourceSession> {
    const testCase = currentRunningCase();
    const directResources = resourceMapFromEntries(directResourceEntries(steps));
    const runtimes = stepRuntimeGraphs(steps);
    const combinedResources = combinedResourceEntries(steps, testCase.workId);
    const graph = createScopedResourceGraph(combinedResources);
    const acquirer = createManagedResourceAcquirer(stores, options);

    const handles = await managedResourceHandles(acquirer, graph, testCase, signal);

    return composedResourceSession(
        directResources,
        runtimes,
        managedResourceSession(combinedResources, handles, stores.checks),
        testCase.workId
    );
}

export async function acquireManagedComposedResources(
    request: ManagedComposedResourcesRequest
): Promise<ComposedResourceSession> {
    try {
        return await acquireComposedResourcesWithLifecycle(
            request.stores,
            request.options,
            request.steps,
            request.signal
        );
    } catch (error: unknown) {
        throw resourceWrapperErrorFromUnknown(request.messages.acquisitionFailure, error);
    }
}

export async function acquireManagedResourceScopes(
    request: ManagedResourceScopesRequest
): Promise<void> {
    const combinedResources = combinedResourceEntries(request.steps, request.testCase.workId);
    const graph = createScopedResourceGraph(combinedResources);
    const acquirer = createManagedResourceAcquirer(request.stores, request.options);

    for (const node of graph.order) {
        if (
            request.scopes.has(node.descriptor.scope) &&
            request.boundaryKeys.has(boundaryFor(node.descriptor, request.testCase).key)
        ) {
            await acquirer.acquire(node.descriptor, request.testCase, request.signal);
        }
    }
}
