import type { HttpTranscript } from '../packages/simulation/transcript.entry-point.ts';
import { emptyTranscriptView } from '../transcript/http-transcript.ts';
import type {
    Awaitable,
    ExecutionRequirement,
    ResourceDefinition,
    ResourceDependencies,
    ResourceProjectionPayload,
    ResourceScope
} from './resources.ts';
import {
    defineLocalServiceResource,
    isProjectedLocalServiceScope,
    type LocalServiceAddressRequest,
    type LocalServiceConsumerHandle,
    type LocalServiceCreationContext,
    type LocalServiceDisposalContext,
    type LocalServiceHandleProjection,
    type LocalServiceAddress,
    type ProjectedLocalServiceResourceDefinitionInput,
    type ProjectedLocalServiceScope
} from './local-service-resource.ts';

export type LocalHttpServiceHandle = {
    readonly baseUrl: string;
    readonly endpoint: LocalServiceAddress;
    readonly transcript: HttpTranscript<unknown>;
};

type CustomLocalHttpTranscriptPolicy<Context> = {
    readonly kind: 'custom';
    readonly transcript: (server: LocalHttpServer) => HttpTranscript<Context>;
};

type DisabledLocalHttpTranscriptPolicy = { readonly kind: 'disabled'; };

type LocalHttpTranscriptPolicies<Context> = {
    readonly custom: CustomLocalHttpTranscriptPolicy<Context>;
    readonly disabled: DisabledLocalHttpTranscriptPolicy;
};

export type LocalHttpTranscriptPolicy<Context = unknown> = LocalHttpTranscriptPolicies<Context>[
    keyof LocalHttpTranscriptPolicies<Context>
];

export type LocalHttpResourceHandle<Handle extends LocalServiceConsumerHandle, Context = null> = Handle & {
    readonly transcript: HttpTranscript<Context>;
};

type TranscriptPolicyInput = readonly [] | readonly [LocalHttpTranscriptPolicy];

type PolicyContext<Policy> = Policy extends CustomLocalHttpTranscriptPolicy<infer Value> ? Value : null;

type TranscriptContext<Input extends TranscriptPolicyInput> = PolicyContext<Input[0]>;

type LocalHttpServerAddress = {
    readonly port: number;
};

export type LocalHttpServer = {
    readonly address: () => LocalHttpServerAddress | string | null;
    readonly close: (callback: (error?: Error) => void) => unknown;
    readonly listen: (port: number, host: string) => unknown;
    readonly listening: boolean;
    readonly off: {
        (event: 'error', listener: (error: Error) => void): unknown;
        (event: 'listening', listener: () => void): unknown;
    };
    readonly once: {
        (event: 'error', listener: (error: Error) => void): unknown;
        (event: 'listening', listener: () => void): unknown;
    };
};

export type LocalHttpDefinition<
    Name extends string,
    ConsumerHandle extends LocalServiceConsumerHandle,
    Scope extends ResourceScope,
    Dependencies extends ResourceDependencies
> = {
    readonly address: LocalServiceAddressRequest;
    readonly dependencies: Dependencies;
    readonly dispose: (
        server: LocalHttpServer,
        context: LocalServiceDisposalContext<Dependencies>
    ) => Awaitable<void>;
    readonly name: Name;
    readonly ready: (
        server: LocalHttpServer,
        context: LocalServiceCreationContext<Dependencies>
    ) => Awaitable<ConsumerHandle>;
    readonly requirements: readonly ExecutionRequirement[];
    readonly scope: Scope;
    readonly start: (context: LocalServiceCreationContext<Dependencies>) => Awaitable<LocalHttpServer>;
};

export type LocalHttpServiceResourceInput<
    Name extends string,
    ConsumerHandle extends LocalServiceConsumerHandle,
    Scope extends ResourceScope,
    Dependencies extends ResourceDependencies
> = {
    readonly address: LocalServiceAddressRequest;
    readonly createServer: (
        context: LocalServiceCreationContext<Dependencies>
    ) => LocalHttpServer;
    readonly dependencies: Dependencies;
    readonly dispose: (
        server: LocalHttpServer,
        context: LocalServiceDisposalContext<Dependencies>
    ) => Awaitable<void>;
    readonly handle: (
        service: LocalHttpServiceHandle,
        server: LocalHttpServer,
        context: LocalServiceCreationContext<Dependencies>
    ) => ConsumerHandle;
    readonly name: Name;
    readonly requirements: readonly ExecutionRequirement[];
    readonly scope: Scope;
};

type ProjectedHttpServiceInput<
    Name extends string,
    ConsumerHandle extends LocalServiceConsumerHandle,
    Projection extends ResourceProjectionPayload,
    ProjectedConsumerHandle,
    Dependencies extends ResourceDependencies
> = {
    readonly address: LocalServiceAddressRequest;
    readonly createServer: LocalHttpServiceResourceInput<
        Name,
        ConsumerHandle,
        ProjectedLocalServiceScope,
        Dependencies
    >['createServer'];
    readonly dependencies: Dependencies;
    readonly deserializeHandle: LocalServiceHandleProjection<
        ConsumerHandle,
        Projection,
        ProjectedConsumerHandle,
        Dependencies
    >['deserializeHandle'];
    readonly dispose: LocalHttpServiceResourceInput<
        Name,
        ConsumerHandle,
        ProjectedLocalServiceScope,
        Dependencies
    >['dispose'];
    readonly handle: LocalHttpServiceResourceInput<
        Name,
        ConsumerHandle,
        ProjectedLocalServiceScope,
        Dependencies
    >['handle'];
    readonly name: Name;
    readonly requirements: readonly ExecutionRequirement[];
    readonly scope: ProjectedLocalServiceScope;
    readonly serializeHandle: LocalServiceHandleProjection<
        ConsumerHandle,
        Projection,
        ProjectedConsumerHandle,
        Dependencies
    >['serializeHandle'];
};

type MaybeProjectedHttpServiceInput<
    Name extends string,
    ConsumerHandle extends LocalServiceConsumerHandle,
    Projection extends ResourceProjectionPayload,
    ProjectedConsumerHandle extends LocalServiceConsumerHandle,
    Dependencies extends ResourceDependencies
> = {
    readonly address: LocalServiceAddressRequest;
    readonly createServer: LocalHttpServiceResourceInput<
        Name,
        ConsumerHandle,
        ResourceScope,
        Dependencies
    >['createServer'];
    readonly dependencies: Dependencies;
    readonly deserializeHandle?: LocalServiceHandleProjection<
        ConsumerHandle,
        Projection,
        ProjectedConsumerHandle,
        Dependencies
    >['deserializeHandle'];
    readonly dispose: LocalHttpServiceResourceInput<Name, ConsumerHandle, ResourceScope, Dependencies>['dispose'];
    readonly handle: LocalHttpServiceResourceInput<Name, ConsumerHandle, ResourceScope, Dependencies>['handle'];
    readonly name: Name;
    readonly requirements: readonly ExecutionRequirement[];
    readonly scope: ResourceScope;
    readonly serializeHandle?: LocalServiceHandleProjection<
        ConsumerHandle,
        Projection,
        ProjectedConsumerHandle,
        Dependencies
    >['serializeHandle'];
};

export function withTranscript<Handle extends LocalServiceConsumerHandle, Context>(
    handle: Handle,
    transcript: HttpTranscript<Context>
): LocalHttpResourceHandle<Handle, Context> {
    return Object.freeze({ ...handle, transcript });
}

export type DefineLocalHttpService = <
    const Name extends string,
    ConsumerHandle extends LocalServiceConsumerHandle,
    Scope extends ResourceScope,
    const Dependencies extends ResourceDependencies
>(
    input: LocalHttpServiceResourceInput<Name, ConsumerHandle, Scope, Dependencies>,
    policy: LocalHttpTranscriptPolicy | null
) => LocalHttpDefinition<Name, LocalHttpResourceHandle<ConsumerHandle, unknown>, Scope, Dependencies>;

function projectedHttpDefinition<
    const Name extends string,
    ConsumerHandle extends LocalServiceConsumerHandle,
    Projection extends ResourceProjectionPayload,
    ProjectedConsumerHandle extends LocalServiceConsumerHandle,
    const Dependencies extends ResourceDependencies
>(
    input: ProjectedHttpServiceInput<
        Name,
        ConsumerHandle,
        Projection,
        ProjectedConsumerHandle,
        Dependencies
    >,
    policy: LocalHttpTranscriptPolicy | null,
    defineService: DefineLocalHttpService
): ProjectedLocalServiceResourceDefinitionInput<
    Name,
    LocalHttpServer,
    LocalHttpResourceHandle<ConsumerHandle, unknown>,
    Projection,
    LocalHttpResourceHandle<ProjectedConsumerHandle, unknown>,
    ProjectedLocalServiceScope,
    Dependencies
> {
    return {
        ...defineService(input, policy),
        serializeHandle: input.serializeHandle,
        deserializeHandle(payload, context) {
            return withTranscript(input.deserializeHandle(payload, context), emptyTranscriptView());
        }
    };
}

function assertProjectedHttpService<
    ConsumerHandle extends LocalServiceConsumerHandle,
    Projection extends ResourceProjectionPayload,
    ProjectedConsumerHandle extends LocalServiceConsumerHandle,
    Dependencies extends ResourceDependencies
>(
    input: MaybeProjectedHttpServiceInput<
        string,
        ConsumerHandle,
        Projection,
        ProjectedConsumerHandle,
        Dependencies
    >
): asserts input is ProjectedHttpServiceInput<
    string,
    ConsumerHandle,
    Projection,
    ProjectedConsumerHandle,
    Dependencies
> {
    if (input.serializeHandle === undefined || input.deserializeHandle === undefined) {
        throw new TypeError('Projected local HTTP services require handle projection callbacks.');
    }
}

export type CreateLocalHttpServiceResource = {
    <
        const Name extends string,
        ConsumerHandle extends LocalServiceConsumerHandle,
        Scope extends Exclude<ResourceScope, 'per-run'>,
        const Dependencies extends ResourceDependencies,
        const PolicyInput extends readonly [] | readonly [LocalHttpTranscriptPolicy]
    >(
        input: LocalHttpServiceResourceInput<Name, ConsumerHandle, Scope, Dependencies>,
        ...policyInput: PolicyInput
    ): ResourceDefinition<
        Name,
        LocalHttpResourceHandle<ConsumerHandle, TranscriptContext<PolicyInput>>,
        Dependencies
    >;
    <
        const Name extends string,
        ConsumerHandle extends LocalServiceConsumerHandle,
        Projection extends ResourceProjectionPayload,
        ProjectedConsumerHandle extends LocalServiceConsumerHandle,
        const Dependencies extends ResourceDependencies,
        const PolicyInput extends readonly [] | readonly [LocalHttpTranscriptPolicy]
    >(
        input: ProjectedHttpServiceInput<
            Name,
            ConsumerHandle,
            Projection,
            ProjectedConsumerHandle,
            Dependencies
        >,
        ...policyInput: PolicyInput
    ): ResourceDefinition<
        Name,
        LocalHttpResourceHandle<ConsumerHandle, TranscriptContext<PolicyInput>>,
        Dependencies,
        LocalHttpResourceHandle<ProjectedConsumerHandle, TranscriptContext<PolicyInput>>
    >;
};

export function localHttpServiceFactory(defineService: DefineLocalHttpService): CreateLocalHttpServiceResource {
    function createLocalHttpServiceResource<
        const Name extends string,
        ConsumerHandle extends LocalServiceConsumerHandle,
        Scope extends Exclude<ResourceScope, 'per-run'>,
        const Dependencies extends ResourceDependencies,
        const PolicyInput extends readonly [] | readonly [LocalHttpTranscriptPolicy]
    >(
        input: LocalHttpServiceResourceInput<Name, ConsumerHandle, Scope, Dependencies>,
        ...policyInput: PolicyInput
    ): ResourceDefinition<
        Name,
        LocalHttpResourceHandle<ConsumerHandle, TranscriptContext<PolicyInput>>,
        Dependencies
    >;
    function createLocalHttpServiceResource<
        const Name extends string,
        ConsumerHandle extends LocalServiceConsumerHandle,
        Projection extends ResourceProjectionPayload,
        ProjectedConsumerHandle extends LocalServiceConsumerHandle,
        const Dependencies extends ResourceDependencies,
        const PolicyInput extends readonly [] | readonly [LocalHttpTranscriptPolicy]
    >(
        input: ProjectedHttpServiceInput<
            Name,
            ConsumerHandle,
            Projection,
            ProjectedConsumerHandle,
            Dependencies
        >,
        ...policyInput: PolicyInput
    ): ResourceDefinition<
        Name,
        LocalHttpResourceHandle<ConsumerHandle, TranscriptContext<PolicyInput>>,
        Dependencies,
        LocalHttpResourceHandle<ProjectedConsumerHandle, TranscriptContext<PolicyInput>>
    >;
    function createLocalHttpServiceResource<
        const Name extends string,
        ConsumerHandle extends LocalServiceConsumerHandle,
        const Dependencies extends ResourceDependencies,
        Projection extends ResourceProjectionPayload,
        ProjectedConsumerHandle extends LocalServiceConsumerHandle
    >(
        input: MaybeProjectedHttpServiceInput<
            Name,
            ConsumerHandle,
            Projection,
            ProjectedConsumerHandle,
            Dependencies
        >,
        ...policyInput: readonly [] | readonly [LocalHttpTranscriptPolicy]
    ): unknown {
        const policy = policyInput[0] ?? null;

        if (isProjectedLocalServiceScope(input.scope)) {
            assertProjectedHttpService(input);

            return defineLocalServiceResource(projectedHttpDefinition(input, policy, defineService));
        }

        return defineLocalServiceResource({
            ...defineService(input, policy),
            scope: input.scope
        });
    }

    return createLocalHttpServiceResource;
}
