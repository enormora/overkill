import type {
    BodyImplementation,
    BodyReference,
    RuntimeAttachments,
    ResourceAttachedTestBody,
    TestBody,
    TestScope
} from '../engine/test-backbone.entry-point.ts';
import {
    isDefinedResource,
    isDefinedRuntimeGraph,
    type AnyResourceDefinition,
    type ResourceContext,
    type ResourceMap,
    type RuntimeGraph,
    type RuntimeScopeContext
} from '../resources/resource-composition.entry-point.ts';
import {
    attachComposedResourceBody
} from './resource-wrapper-composition.ts';
import {
    resourcesWrapperStep,
    resourceWrapperStep,
    runtimeWrapperStep
} from './resource-wrapper-data.ts';

type ResourceLifecycleScope = Pick<TestScope, 'cleanup' | 'signal'>;

type TestBodyWithScope<Scope extends ResourceLifecycleScope, Result = ReturnType<TestBody>> = (scope: Scope) => Result;

export type RuntimeTestScope<
    Graph extends RuntimeGraph,
    Scope extends ResourceLifecycleScope = TestScope
> = Scope & {
    readonly attachments: RuntimeAttachments;
    readonly runtimes: RuntimeScopeContext<Graph>;
};

export type RuntimeTestBody<
    Graph extends RuntimeGraph,
    Scope extends ResourceLifecycleScope = TestScope,
    Result = ReturnType<TestBody>
> = (scope: RuntimeTestScope<Graph, Scope>) => Promise<Result> | Result;

export type ResourceScopeContext<Resources extends ResourceMap> = ResourceContext<Resources>;

export type ResourceTestScope<
    Resources extends ResourceMap,
    Scope extends ResourceLifecycleScope = TestScope
> = Scope & {
    readonly attachments: RuntimeAttachments;
    readonly resources: ResourceScopeContext<Resources>;
};

export type ResourceTestBody<
    Resources extends ResourceMap,
    Scope extends ResourceLifecycleScope = TestScope,
    Result = ReturnType<TestBody>
> = (scope: ResourceTestScope<Resources, Scope>) => Promise<Result> | Result;

type WrappedBodyResult<Result> = Awaited<Result> extends Awaited<ReturnType<TestBody>> ? Awaited<ReturnType<TestBody>>
    : Awaited<Result>;

type WrappedBody<Scope extends ResourceLifecycleScope, Result> = ResourceAttachedTestBody<
    TestBodyWithScope<Scope, Promise<WrappedBodyResult<Result>>>
>;

export type RuntimeWrappedTestBody<
    Graph extends RuntimeGraph = RuntimeGraph,
    Scope extends ResourceLifecycleScope = TestScope,
    Result = ReturnType<TestBody>
> = [Graph] extends [RuntimeGraph] ? WrappedBody<Scope, Result> : never;

export type ResourceWrappedTestBody<
    Resources extends ResourceMap = ResourceMap,
    Scope extends ResourceLifecycleScope = TestScope,
    Result = ReturnType<TestBody>
> = [Resources] extends [ResourceMap] ? WrappedBody<Scope, Result> : never;

type ResourceEntry = {
    readonly key: string;
    readonly resource: AnyResourceDefinition;
};

function ensureResource(resource: unknown, wrapperName: string): AnyResourceDefinition {
    if (!isDefinedResource(resource)) {
        throw new TypeError(`${wrapperName}() requires resource descriptors.`);
    }

    return resource;
}

function ensureRuntimeGraph(runtimeGraph: unknown): RuntimeGraph {
    if (!isDefinedRuntimeGraph(runtimeGraph)) {
        throw new TypeError('withRuntime() requires a runtime descriptor.');
    }

    return runtimeGraph;
}

function isResourceMapInput(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readResources(resources: unknown): readonly ResourceEntry[] {
    if (!isResourceMapInput(resources)) {
        throw new TypeError('withResources() requires a resource descriptor map.');
    }

    const resourceEntries = Object.entries(resources);

    if (resourceEntries.length === 0) {
        throw new TypeError('withResources() requires at least one resource descriptor.');
    }

    return resourceEntries.map(function readResource([ key, resource ]) {
        return {
            key,
            resource: ensureResource(resource, 'withResources')
        };
    });
}

export function withRuntime<
    Graph extends RuntimeGraph,
    Scope extends ResourceLifecycleScope = TestScope,
    Result = ReturnType<TestBody>
>(
    runtimeGraph: Graph,
    body: RuntimeTestBody<Graph, Scope, Result>
): RuntimeWrappedTestBody<Graph, Scope, Result>;
export function withRuntime<
    Scope extends ResourceLifecycleScope = TestScope,
    Result = ReturnType<TestBody>
>(
    runtimeGraph: RuntimeGraph,
    body: BodyReference<never, Result>
): ResourceAttachedTestBody<BodyReference<Scope, Promise<WrappedBodyResult<Result>>>>;
export function withRuntime<
    Graph extends RuntimeGraph,
    Scope extends ResourceLifecycleScope = TestScope,
    Result = ReturnType<TestBody>
>(
    runtimeGraph: Graph,
    body: BodyReference<never, Result> | RuntimeTestBody<Graph, Scope, Result>
): ResourceAttachedTestBody<BodyImplementation<Scope, Promise<WrappedBodyResult<Result>>>>;
export function withRuntime<
    Graph extends RuntimeGraph,
    Scope extends ResourceLifecycleScope = TestScope,
    Result = ReturnType<TestBody>
>(
    runtimeGraph: Graph,
    body: BodyReference<never, Result> | RuntimeTestBody<Graph, Scope, Result>
): ResourceAttachedTestBody<BodyImplementation<Scope, Promise<WrappedBodyResult<Result>>>> {
    const runtime = ensureRuntimeGraph(runtimeGraph);

    return attachComposedResourceBody<Scope, WrappedBodyResult<Result>>(
        runtimeWrapperStep(runtime),
        body,
        'withRuntime'
    );
}

export function withResource<
    const Resource extends AnyResourceDefinition,
    Scope extends ResourceLifecycleScope = TestScope,
    Result = ReturnType<TestBody>
>(
    resource: Resource,
    body: ResourceTestBody<Record<Resource['name'], Resource>, Scope, Result>
): ResourceWrappedTestBody<Record<Resource['name'], Resource>, Scope, Result>;
export function withResource<
    Scope extends ResourceLifecycleScope = TestScope,
    Result = ReturnType<TestBody>
>(
    resource: AnyResourceDefinition,
    body: BodyReference<never, Result>
): ResourceAttachedTestBody<BodyReference<Scope, Promise<WrappedBodyResult<Result>>>>;
export function withResource<
    const Resource extends AnyResourceDefinition,
    Scope extends ResourceLifecycleScope = TestScope,
    Result = ReturnType<TestBody>
>(
    resource: Resource,
    body: BodyReference<never, Result> | ResourceTestBody<Record<Resource['name'], Resource>, Scope, Result>
): ResourceAttachedTestBody<BodyImplementation<Scope, Promise<WrappedBodyResult<Result>>>>;
export function withResource<
    const Resource extends AnyResourceDefinition,
    Scope extends ResourceLifecycleScope = TestScope,
    Result = ReturnType<TestBody>
>(
    resource: Resource,
    body: BodyReference<never, Result> | ResourceTestBody<Record<Resource['name'], Resource>, Scope, Result>
): ResourceAttachedTestBody<BodyImplementation<Scope, Promise<WrappedBodyResult<Result>>>> {
    const descriptor = ensureResource(resource, 'withResource');

    return attachComposedResourceBody<Scope, WrappedBodyResult<Result>>(
        resourceWrapperStep(descriptor),
        body,
        'withResource'
    );
}

export function withResources<
    const Resources extends ResourceMap,
    Scope extends ResourceLifecycleScope = TestScope,
    Result = ReturnType<TestBody>
>(
    resources: Resources,
    body: ResourceTestBody<Resources, Scope, Result>
): ResourceWrappedTestBody<Resources, Scope, Result>;
export function withResources<
    Scope extends ResourceLifecycleScope = TestScope,
    Result = ReturnType<TestBody>
>(
    resources: ResourceMap,
    body: BodyReference<never, Result>
): ResourceAttachedTestBody<BodyReference<Scope, Promise<WrappedBodyResult<Result>>>>;
export function withResources<
    const Resources extends ResourceMap,
    Scope extends ResourceLifecycleScope = TestScope,
    Result = ReturnType<TestBody>
>(
    resources: Resources,
    body: BodyReference<never, Result> | ResourceTestBody<Resources, Scope, Result>
): ResourceAttachedTestBody<BodyImplementation<Scope, Promise<WrappedBodyResult<Result>>>>;
export function withResources<
    const Resources extends ResourceMap,
    Scope extends ResourceLifecycleScope = TestScope,
    Result = ReturnType<TestBody>
>(
    resources: Resources,
    body: BodyReference<never, Result> | ResourceTestBody<Resources, Scope, Result>
): ResourceAttachedTestBody<BodyImplementation<Scope, Promise<WrappedBodyResult<Result>>>> {
    readResources(resources);

    return attachComposedResourceBody<Scope, WrappedBodyResult<Result>>(
        resourcesWrapperStep(resources),
        body,
        'withResources'
    );
}
