import { withStandaloneResourceChecks } from '../resource-check-delivery.ts';
import type { WorkloadInput } from '../test-backbone/workload-input.ts';
import { resourceAttachments } from '../attachments/attachment-context.ts';
import { ResourceCheckError } from './resource-check-error.ts';
import {
    resourceCheckInstallers,
    createResourceCheckSession,
    type ResourceCheckSession
} from './resource-checks.ts';
import { projectReferencedResourceHandle } from './resource-reference-projection.ts';
import { boundWorkloadResources, type ResourceAcquisitionContext } from './resource-workload-binding.ts';
import type {
    ResourceSessionContract,
    ResourceSessionDisposalContext as SessionDisposalContext,
    AnyResourceDefinition,
    Awaitable,
    ResourceContext,
    ResourceCreationContext,
    ResourceDependencies,
    ResourceDisposalContext,
    ResourceScenarioSlots
} from './resources.ts';
import {
    callableResourceDefinition,
    createResourceGraph,
    resourceEntries,
    type ResourceDisposeCallback,
    type ResourceGraph,
    type ResourceNode
} from './resource-graph.ts';
import {
    lifecycleFailures,
    resourceLifecycleError,
    type ResourceLifecycleFailure
} from './resource-lifecycle-error.ts';
import {
    acquisitionResourceScenarioBindings,
    exposeResourceHandle
} from './resource-scenario-binding.ts';

type Mutable<Value> = {
    -readonly [Key in keyof Value]: Value[Key];
};

type ResourceAcquisitionResult = {
    readonly ownerHandles: ReadonlyMap<AnyResourceDefinition, unknown>;
    readonly checks: ReadonlyMap<AnyResourceDefinition, ResourceCheckSession>;
    readonly resourceHandles: ReadonlyMap<AnyResourceDefinition, unknown>;
};

type ResourceAcquisition = {
    readonly acquire: (graph: ResourceGraph) => Promise<ResourceAcquisitionResult>;
    readonly dependencies: (dependencies: ResourceDependencies) => Promise<ResourceContext<ResourceDependencies>>;
    readonly failStartup: (graph: ResourceGraph, failures: readonly ResourceLifecycleFailure[]) => Promise<never>;
    readonly resource: (resource: AnyResourceDefinition) => Promise<unknown>;
    readonly start: (resource: AnyResourceDefinition) => Promise<unknown>;
};
const directResourceAcquisitionContext: ResourceAcquisitionContext = {
    acquisitionFailureMessage: 'Resource acquisition failed.',
    fallbackResourceName: 'resource'
};

type SessionInput<Resources extends ResourceDependencies> = {
    readonly resources: Resources;
    readonly signal: AbortSignal;
    readonly workload: WorkloadInput;
} | {
    readonly resources: Resources;
    readonly signal: AbortSignal;
};

export type StartResourcesRequest<Graph extends ResourceDependencies> = RootedInput<Graph> | SessionInput<Graph>;

export type ResourceSessionDisposalContext = SessionDisposalContext;
export type ResourceSession<Resources extends ResourceDependencies> = ResourceSessionContract<
    ResourceContext<Resources>
>;

function acquiredDependencyHandles(
    dependencies: ResourceDependencies,
    handles: ReadonlyMap<AnyResourceDefinition, unknown>
): ResourceContext<ResourceDependencies> {
    const context: Mutable<Record<string, unknown>> = {};

    for (const [ key, resource ] of resourceEntries(dependencies)) {
        context[key] = handles.get(resource);
    }

    return Object.freeze(context);
}

function acquireResourceHandle(
    resource: AnyResourceDefinition,
    context: ResourceCreationContext<ResourceDependencies, ResourceScenarioSlots>
): Awaitable<unknown> {
    return callableResourceDefinition(resource).acquire(context);
}

function disposeResourceHandle(
    dispose: ResourceDisposeCallback,
    handle: unknown,
    context: ResourceDisposalContext<ResourceDependencies, ResourceScenarioSlots>
): Awaitable<void> {
    return dispose(handle, context);
}

type ResourceOwnership = {
    readonly ownerHandles: ReadonlyMap<AnyResourceDefinition, unknown>;
    readonly resourceHandles: ReadonlyMap<AnyResourceDefinition, unknown>;
    readonly checks: ReadonlyMap<AnyResourceDefinition, ResourceCheckSession>;
};
async function closeResourceOwner(
    node: ResourceNode,
    ownership: ResourceOwnership,
    signal: AbortSignal
): Promise<void> {
    const { dispose } = callableResourceDefinition(node.descriptor);
    async function disposeOwner(cleanupSignal: AbortSignal): Promise<void> {
        if (dispose === null) {
            return;
        }
        await disposeResourceHandle(dispose, ownership.ownerHandles.get(node.descriptor), {
            attachments: resourceAttachments(node.descriptor.name),
            dependencies: acquiredDependencyHandles(node.descriptor.dependencies, ownership.resourceHandles),
            scenarios: acquisitionResourceScenarioBindings(node.descriptor),
            signal: cleanupSignal,
            workload: null
        });
    }
    const observation = ownership.checks.get(node.descriptor);
    if (observation === undefined) {
        await disposeOwner(signal);
    } else {
        await observation.close(disposeOwner);
    }
}
async function disposeResource(
    node: ResourceNode,
    ownership: ResourceOwnership,
    signal: AbortSignal
): Promise<ResourceLifecycleFailure | null> {
    if (!ownership.ownerHandles.has(node.descriptor)) {
        return null;
    }
    try {
        await closeResourceOwner(node, ownership, signal);
        return null;
    } catch (error: unknown) {
        return { cause: error, phase: 'dispose', resourceName: node.descriptor.name };
    }
}

export async function disposeResources(
    order: readonly ResourceNode[],
    ownership: ResourceOwnership,
    signal: AbortSignal
): Promise<readonly ResourceLifecycleFailure[]> {
    const failures: ResourceLifecycleFailure[] = [];

    for (const node of order.toReversed()) {
        const failure = await disposeResource(node, ownership, signal);

        if (failure !== null) {
            failures.push(failure);
        }
    }

    return failures;
}

async function disposeResourceSession(
    order: readonly ResourceNode[],
    ownership: ResourceOwnership,
    signal: AbortSignal
): Promise<void> {
    const failures = await disposeResources(order, ownership, signal);

    if (failures.length > 0) {
        throw resourceLifecycleError('Resource disposal failed.', failures, failures[0]?.cause);
    }
}

type ResourceObservationAdmission = {
    readonly remember: (resource: AnyResourceDefinition, observation: ResourceCheckSession) => void;
    readonly signal: AbortSignal;
    readonly controller: AbortController;
};
async function installResourceObservation(
    resource: AnyResourceDefinition,
    handle: unknown,
    admission: ResourceObservationAdmission
): Promise<void> {
    if (resourceCheckInstallers(resource).length === 0) {
        return;
    }
    const observation = createResourceCheckSession(resource, handle, {
        kind: 'standalone',
        stop(cause) {
            admission.controller.abort(cause);
        }
    });
    admission.remember(resource, observation);
    await observation.install(admission.signal);
    admission.signal.throwIfAborted();
}

function createResourceAcquisition(
    signal: AbortSignal,
    acquisitionContext: ResourceAcquisitionContext
): ResourceAcquisition {
    const abortController = new AbortController();
    const acquisitionSignal = AbortSignal.any([ signal, abortController.signal ]);
    const checks = new Map<AnyResourceDefinition, ResourceCheckSession>();
    const acquisitions = new Map<AnyResourceDefinition, Promise<unknown>>();
    const ownerHandles = new Map<AnyResourceDefinition, unknown>();
    const resourceHandles = new Map<AnyResourceDefinition, unknown>();
    const acquisition: ResourceAcquisition = {
        async acquire(graph) {
            const results = await Promise.allSettled(
                graph.topLevelEntries.map(async function acquireTopLevel([ , resource ]) {
                    return await acquisition.resource(resource);
                })
            );
            const failures = lifecycleFailures(results, acquisitionContext.fallbackResourceName);

            if (failures.length > 0) {
                return await acquisition.failStartup(graph, failures);
            }

            return { ownerHandles, resourceHandles, checks };
        },
        async dependencies(dependencies) {
            const context: Mutable<Record<string, unknown>> = {};

            await Promise.all(
                resourceEntries(dependencies).map(async function acquireDependency([ key, dependency ]) {
                    context[key] = await acquisition.resource(dependency);
                })
            );

            return Object.freeze(context);
        },
        async failStartup(graph, failures) {
            abortController.abort(failures[0]?.cause);

            const disposalFailures = await disposeResources(
                graph.order,
                { ownerHandles, resourceHandles, checks },
                signal
            );

            throw resourceLifecycleError(acquisitionContext.acquisitionFailureMessage, [
                ...failures,
                ...disposalFailures
            ], failures[0]?.cause);
        },
        async resource(resource) {
            const existingAcquisition = acquisitions.get(resource);

            if (existingAcquisition !== undefined) {
                return await existingAcquisition;
            }

            const resourceAcquisition = acquisition.start(resource);

            acquisitions.set(resource, resourceAcquisition);

            return await resourceAcquisition;
        },
        async start(resource) {
            const dependencies = await acquisition.dependencies(resource.dependencies);

            try {
                const ownerHandle = await acquireResourceHandle(resource, {
                    attachments: resourceAttachments(resource.name),
                    dependencies,
                    scenarios: acquisitionResourceScenarioBindings(resource),
                    signal: acquisitionSignal,
                    workload: null
                });
                ownerHandles.set(resource, ownerHandle);
                await installResourceObservation(resource, ownerHandle, {
                    remember(descriptor, observation) {
                        checks.set(descriptor, observation);
                    },
                    signal: acquisitionSignal,
                    controller: abortController
                });
                const resourceHandle = exposeResourceHandle(
                    resource,
                    projectReferencedResourceHandle(resource, ownerHandle, dependencies)
                );

                resourceHandles.set(resource, resourceHandle);

                return resourceHandle;
            } catch (error: unknown) {
                abortController.abort(error);
                throw resourceLifecycleError(`Resource "${resource.name}" acquisition failed.`, [
                    { cause: error, phase: 'acquire', resourceName: resource.name }
                ], error);
            }
        }
    };

    return acquisition;
}

function isResourceContext<Resources extends ResourceDependencies>(
    context: Readonly<Record<string, unknown>>,
    resources: Resources
): context is ResourceContext<Resources> {
    for (const key of Object.keys(resources)) {
        if (!Object.hasOwn(context, key)) {
            return false;
        }
    }

    return true;
}

function resourceContext<Resources extends ResourceDependencies>(
    resources: Resources,
    handles: ReadonlyMap<AnyResourceDefinition, unknown>
): ResourceContext<Resources> {
    const context: Record<string, unknown> = {};

    for (const [ key, resource ] of resourceEntries(resources)) {
        context[key] = handles.get(resource);
    }

    const frozenContext = Object.freeze(context);

    if (isResourceContext(frozenContext, resources)) {
        return frozenContext;
    }

    throw resourceLifecycleError('Resource context is incomplete.', [
        { cause: resources, phase: 'graph', resourceName: 'resource' }
    ], resources);
}

export async function acquireResourceGraph<Resources extends ResourceDependencies>(
    request: StartResourcesRequest<Resources>,
    context: ResourceAcquisitionContext
): Promise<{
    readonly context: ResourceContext<Resources>;
    readonly ownerHandles: ReadonlyMap<AnyResourceDefinition, unknown>;
    readonly checks: ReadonlyMap<AnyResourceDefinition, ResourceCheckSession>;
    readonly order: readonly ResourceNode[];
    readonly resourceHandles: ReadonlyMap<AnyResourceDefinition, unknown>;
}> {
    const resources = boundWorkloadResources(request, context);
    const graph = createResourceGraph(resources);
    const acquisition = await createResourceAcquisition(request.signal, context).acquire(graph);

    return {
        context: resourceContext(
            request.resources,
            new Map(
                Object.entries(request.resources).map(
                    function originalResourceEntry([ key, resource ]) {
                        const bound = resources[key];
                        return [ resource, bound === undefined ? undefined : acquisition.resourceHandles.get(bound) ];
                    }
                )
            )
        ),
        ownerHandles: acquisition.ownerHandles,
        checks: acquisition.checks,
        order: graph.order,
        resourceHandles: acquisition.resourceHandles
    };
}

type RootedInput<Resources extends ResourceDependencies> = SessionInput<Resources> & {
    readonly projectRoot: string;
};

function hasProjectRoot<Resources extends ResourceDependencies>(
    request: StartResourcesRequest<Resources>
): request is RootedInput<Resources> {
    return Object.hasOwn(request, 'projectRoot');
}

type DisposableSession<Resources extends ResourceDependencies> = {
    readonly context: ResourceContext<Resources>;
    readonly resourceChecks: ResourceSession<Resources>['resourceChecks'];
    readonly disposeOnce: (context: ResourceSessionDisposalContext) => Promise<void>;
};

export function runtimeAsyncDisposeSymbol(): symbol {
    const value = Reflect.get(Symbol, 'asyncDispose');
    if (typeof value !== 'symbol') {
        throw new TypeError('Runtime does not provide Symbol.asyncDispose.');
    }
    return value;
}

function isResourceSession<Resources extends ResourceDependencies>(
    session: DisposableSession<Resources>
): session is ResourceSession<Resources> {
    return Reflect.has(session, runtimeAsyncDisposeSymbol());
}

function disposableResourceSession<Resources extends ResourceDependencies>(
    session: DisposableSession<Resources>
): ResourceSession<Resources> {
    Object.defineProperty(session, runtimeAsyncDisposeSymbol(), {
        value: async function disposeResourcesWithInternalSignal(): Promise<void> {
            const controller = new AbortController();
            await session.disposeOnce({ signal: controller.signal });
        }
    });
    if (!isResourceSession(session)) {
        throw new TypeError('Resource session is incomplete.');
    }
    return Object.freeze(session);
}

async function startResourceSession<Resources extends ResourceDependencies>(
    request: StartResourcesRequest<Resources>
): Promise<ResourceSession<Resources>> {
    if (hasProjectRoot(request)) {
        // eslint-disable-next-line import/max-dependencies -- This orchestration boundary consumes the resource-check protocol directly.
        const { startResourceReferenceSession } = await import('./resource-reference-session.ts');
        return await startResourceReferenceSession({
            finish: disposableResourceSession,
            resources: request.resources,
            context: { projectRoot: request.projectRoot },
            signal: request.signal,
            async start() {
                const { projectRoot: _projectRoot, ...local } = request;
                return await startResourceSession(local);
            }
        });
    }
    const acquisition = await acquireResourceGraph(request, directResourceAcquisitionContext);
    let disposal: Promise<void> | null = null;
    const session = {
        context: acquisition.context,
        resourceChecks() {
            return Array.from(acquisition.checks.values()).flatMap(function (check) {
                return check.snapshots();
            });
        },
        async disposeOnce(disposalContext: ResourceSessionDisposalContext): Promise<void> {
            if (disposal === null) {
                disposal = (async function closeObservedSession() {
                    const errors: unknown[] = [];
                    try {
                        await disposeResourceSession(acquisition.order, acquisition, disposalContext.signal);
                    } catch (error: unknown) {
                        errors.push(error);
                    }
                    const snapshots = session.resourceChecks();
                    if (
                        snapshots.some(function failed(snapshot) {
                            return snapshot.failures.length > 0 || snapshot.status.kind !== 'complete';
                        })
                    ) {
                        throw new ResourceCheckError('Resource checks failed.', { resourceChecks: snapshots, errors });
                    }
                    if (errors.length > 0) {
                        throw errors[0];
                    }
                })();
            }

            await disposal;
        }
    };

    return disposableResourceSession<Resources>(session);
}

export async function startResources<Resources extends ResourceDependencies>(
    request: StartResourcesRequest<Resources>
): Promise<ResourceSession<Resources>> {
    return await withStandaloneResourceChecks(async function startSession() {
        return await startResourceSession(request);
    });
}
