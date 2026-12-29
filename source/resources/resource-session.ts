import { withStandaloneResourceChecks } from '../resource-check-delivery.ts';
import { ResourceCheckError } from './resource-check-error.ts';
import type { StartProjectSession } from './resource-session-start.ts';
import type { ResourceAcquisitionContext } from './resource-workload-binding.ts';
import type {
    ResourceSessionContract,
    ResourceSessionDisposalContext as SessionDisposalContext,
    ResourceContext,
    ResourceDependencies
} from './resources.ts';
import type { ResourceNode } from './resource-graph.ts';
import { resourceLifecycleError } from './resource-lifecycle-error.ts';
import {
    acquireResourceGraph,
    disposeResources,
    type ResourceAcquisitionRequest,
    type ResourceOwnership
} from './resource-acquisition.ts';

const directResourceAcquisitionContext: ResourceAcquisitionContext = {
    acquisitionFailureMessage: 'Resource acquisition failed.',
    fallbackResourceName: 'resource'
};

export type StartResourcesRequest<Graph extends ResourceDependencies> =
    ResourceAcquisitionRequest<Graph> |
    RootedInput<Graph>;

export type ResourceSessionDisposalContext = SessionDisposalContext;
export type ResourceSession<Resources extends ResourceDependencies> = ResourceSessionContract<
    ResourceContext<Resources>
>;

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

type RootedInput<Resources extends ResourceDependencies> = ResourceAcquisitionRequest<Resources> & {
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
    request: ResourceAcquisitionRequest<Resources>
): Promise<ResourceSession<Resources>> {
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

async function startRequestedResources<Resources extends ResourceDependencies>(
    request: StartResourcesRequest<Resources>,
    startProjectSession: StartProjectSession
): Promise<ResourceSession<Resources>> {
    if (!hasProjectRoot(request)) {
        return await startResourceSession(request);
    }
    const { projectRoot, ...local } = request;
    return await startProjectSession({
        finish: disposableResourceSession,
        resources: request.resources,
        context: { projectRoot },
        signal: request.signal,
        async start() {
            return await startResourceSession(local);
        }
    });
}

export type StartResources = <Resources extends ResourceDependencies>(
    request: StartResourcesRequest<Resources>
) => Promise<ResourceSession<Resources>>;

export function createStartResources(startProjectSession: StartProjectSession): StartResources {
    return async function startResources(request) {
        return await withStandaloneResourceChecks(async function startSession() {
            return await startRequestedResources(request, startProjectSession);
        });
    };
}
