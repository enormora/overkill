import type { LocalProcessOutput } from './local-process-output.ts';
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
    type ProjectedLocalServiceResourceDefinitionInput,
    type ProjectedLocalServiceScope
} from './local-service-resource.ts';

export type LocalProcessCommand = {
    readonly arguments: readonly string[];
    readonly command: string;
    readonly environment: Readonly<Record<string, string>>;
    readonly workingDirectory: string | null;
};

export type LocalProcessSignal = 'SIGHUP' | 'SIGINT' | 'SIGKILL' | 'SIGTERM' | 'SIGUSR1' | 'SIGUSR2';

export type LocalProcessShutdown = {
    readonly forceSignal: LocalProcessSignal;
    readonly graceMilliseconds: number;
    readonly gracefulSignal: LocalProcessSignal;
};

export type LocalProcessChild = {
    readonly exitCode: number | null;
    readonly kill: (signal: LocalProcessSignal) => boolean;
    readonly once: (
        event: 'close' | 'error' | 'exit',
        listener: ((code: number | null, signal: string | null) => void) | ((error: Error) => void)
    ) => unknown;
    readonly signalCode: string | null;
};

export type LocalProcessOwner = {
    readonly child: LocalProcessChild;
    readonly output: LocalProcessOutput;
};

export type LocalProcessServiceResourceInput<
    Name extends string,
    ConsumerHandle extends LocalServiceConsumerHandle,
    Scope extends ResourceScope,
    Dependencies extends ResourceDependencies
> = {
    readonly address: LocalServiceAddressRequest;
    readonly command: (context: LocalServiceCreationContext<Dependencies>) => Awaitable<LocalProcessCommand>;
    readonly dependencies: Dependencies;
    readonly name: Name;
    readonly outputBufferBytes: number;
    readonly ready: (
        owner: LocalProcessOwner,
        context: LocalServiceCreationContext<Dependencies>
    ) => Awaitable<ConsumerHandle>;
    readonly requirements: readonly ExecutionRequirement[];
    readonly scope: Scope;
    readonly shutdown: LocalProcessShutdown;
};

export type LocalProcessDefinition<
    Name extends string,
    ConsumerHandle extends LocalServiceConsumerHandle,
    Scope extends ResourceScope,
    Dependencies extends ResourceDependencies
> = {
    readonly address: LocalServiceAddressRequest;
    readonly dependencies: Dependencies;
    readonly dispose: (
        owner: LocalProcessOwner,
        context: LocalServiceDisposalContext<Dependencies>
    ) => Awaitable<void>;
    readonly name: Name;
    readonly ready: (
        owner: LocalProcessOwner,
        context: LocalServiceCreationContext<Dependencies>
    ) => Awaitable<ConsumerHandle>;
    readonly requirements: readonly ExecutionRequirement[];
    readonly scope: Scope;
    readonly start: (context: LocalServiceCreationContext<Dependencies>) => Awaitable<LocalProcessOwner>;
};

type ProcessInputValidation = {
    readonly outputBufferBytes: number;
    readonly shutdown: LocalProcessShutdown;
};

type ProjectedProcessServiceInput<
    Name extends string,
    ConsumerHandle extends LocalServiceConsumerHandle,
    Projection extends ResourceProjectionPayload,
    ProjectedConsumerHandle,
    Dependencies extends ResourceDependencies
> = {
    readonly address: LocalServiceAddressRequest;
    readonly command: LocalProcessServiceResourceInput<
        Name,
        ConsumerHandle,
        ProjectedLocalServiceScope,
        Dependencies
    >['command'];
    readonly dependencies: Dependencies;
    readonly deserializeHandle: LocalServiceHandleProjection<
        ConsumerHandle,
        Projection,
        ProjectedConsumerHandle,
        Dependencies
    >['deserializeHandle'];
    readonly name: Name;
    readonly outputBufferBytes: number;
    readonly ready: LocalProcessServiceResourceInput<
        Name,
        ConsumerHandle,
        ProjectedLocalServiceScope,
        Dependencies
    >['ready'];
    readonly requirements: readonly ExecutionRequirement[];
    readonly scope: ProjectedLocalServiceScope;
    readonly serializeHandle: LocalServiceHandleProjection<
        ConsumerHandle,
        Projection,
        ProjectedConsumerHandle,
        Dependencies
    >['serializeHandle'];
    readonly shutdown: LocalProcessShutdown;
};

type MaybeProjectedProcessServiceInput<
    Name extends string,
    ConsumerHandle extends LocalServiceConsumerHandle,
    Projection extends ResourceProjectionPayload,
    ProjectedConsumerHandle,
    Dependencies extends ResourceDependencies
> = {
    readonly address: LocalServiceAddressRequest;
    readonly command: LocalProcessServiceResourceInput<Name, ConsumerHandle, ResourceScope, Dependencies>['command'];
    readonly dependencies: Dependencies;
    readonly deserializeHandle?: LocalServiceHandleProjection<
        ConsumerHandle,
        Projection,
        ProjectedConsumerHandle,
        Dependencies
    >['deserializeHandle'];
    readonly name: Name;
    readonly outputBufferBytes: number;
    readonly ready: LocalProcessServiceResourceInput<Name, ConsumerHandle, ResourceScope, Dependencies>['ready'];
    readonly requirements: readonly ExecutionRequirement[];
    readonly scope: ResourceScope;
    readonly serializeHandle?: LocalServiceHandleProjection<
        ConsumerHandle,
        Projection,
        ProjectedConsumerHandle,
        Dependencies
    >['serializeHandle'];
    readonly shutdown: LocalProcessShutdown;
};

function assertProcessInput(input: ProcessInputValidation): void {
    if (!Number.isSafeInteger(input.outputBufferBytes) || input.outputBufferBytes < 0) {
        throw new TypeError('Local process service outputBufferBytes must be a non-negative integer.');
    }

    if (!Number.isSafeInteger(input.shutdown.graceMilliseconds) || input.shutdown.graceMilliseconds < 0) {
        throw new TypeError('Local process service shutdown.graceMilliseconds must be a non-negative integer.');
    }
}

export type DefineLocalProcessService = <
    const Name extends string,
    ConsumerHandle extends LocalServiceConsumerHandle,
    Scope extends ResourceScope,
    const Dependencies extends ResourceDependencies
>(
    input: LocalProcessServiceResourceInput<Name, ConsumerHandle, Scope, Dependencies>
) => LocalProcessDefinition<Name, ConsumerHandle, Scope, Dependencies>;

function projectedProcessDefinition<
    const Name extends string,
    ConsumerHandle extends LocalServiceConsumerHandle,
    Projection extends ResourceProjectionPayload,
    ProjectedConsumerHandle,
    const Dependencies extends ResourceDependencies
>(
    input: ProjectedProcessServiceInput<
        Name,
        ConsumerHandle,
        Projection,
        ProjectedConsumerHandle,
        Dependencies
    >,
    defineService: DefineLocalProcessService
): ProjectedLocalServiceResourceDefinitionInput<
    Name,
    LocalProcessOwner,
    ConsumerHandle,
    Projection,
    ProjectedConsumerHandle,
    ProjectedLocalServiceScope,
    Dependencies
> {
    return {
        ...defineService(input),
        serializeHandle: input.serializeHandle,
        deserializeHandle: input.deserializeHandle
    };
}

function assertProjectedProcessService<
    ConsumerHandle extends LocalServiceConsumerHandle,
    Projection extends ResourceProjectionPayload,
    ProjectedConsumerHandle,
    Dependencies extends ResourceDependencies
>(
    input: MaybeProjectedProcessServiceInput<
        string,
        ConsumerHandle,
        Projection,
        ProjectedConsumerHandle,
        Dependencies
    >
): asserts input is ProjectedProcessServiceInput<
    string,
    ConsumerHandle,
    Projection,
    ProjectedConsumerHandle,
    Dependencies
> {
    if (input.serializeHandle === undefined || input.deserializeHandle === undefined) {
        throw new TypeError('Projected local process services require handle projection callbacks.');
    }
}

export type CreateLocalProcessServiceResource = {
    <
        const Name extends string,
        ConsumerHandle extends LocalServiceConsumerHandle,
        Scope extends Exclude<ResourceScope, 'per-run'>,
        const Dependencies extends ResourceDependencies
    >(
        input: LocalProcessServiceResourceInput<Name, ConsumerHandle, Scope, Dependencies>
    ): ResourceDefinition<Name, ConsumerHandle, Dependencies>;
    <
        const Name extends string,
        ConsumerHandle extends LocalServiceConsumerHandle,
        Projection extends ResourceProjectionPayload,
        ProjectedConsumerHandle,
        const Dependencies extends ResourceDependencies
    >(
        input: ProjectedProcessServiceInput<
            Name,
            ConsumerHandle,
            Projection,
            ProjectedConsumerHandle,
            Dependencies
        >
    ): ResourceDefinition<Name, ConsumerHandle, Dependencies, ProjectedConsumerHandle>;
};

export function localProcessServiceFactory(
    defineService: DefineLocalProcessService
): CreateLocalProcessServiceResource {
    function createLocalProcessServiceResource<
        const Name extends string,
        ConsumerHandle extends LocalServiceConsumerHandle,
        Scope extends Exclude<ResourceScope, 'per-run'>,
        const Dependencies extends ResourceDependencies
    >(
        input: LocalProcessServiceResourceInput<Name, ConsumerHandle, Scope, Dependencies>
    ): ResourceDefinition<Name, ConsumerHandle, Dependencies>;
    function createLocalProcessServiceResource<
        const Name extends string,
        ConsumerHandle extends LocalServiceConsumerHandle,
        Projection extends ResourceProjectionPayload,
        ProjectedConsumerHandle,
        const Dependencies extends ResourceDependencies
    >(
        input: ProjectedProcessServiceInput<
            Name,
            ConsumerHandle,
            Projection,
            ProjectedConsumerHandle,
            Dependencies
        >
    ): ResourceDefinition<Name, ConsumerHandle, Dependencies, ProjectedConsumerHandle>;
    function createLocalProcessServiceResource<
        const Name extends string,
        ConsumerHandle extends LocalServiceConsumerHandle,
        const Dependencies extends ResourceDependencies,
        Projection extends ResourceProjectionPayload,
        ProjectedConsumerHandle
    >(
        input: MaybeProjectedProcessServiceInput<
            Name,
            ConsumerHandle,
            Projection,
            ProjectedConsumerHandle,
            Dependencies
        >
    ): unknown {
        assertProcessInput(input);

        if (isProjectedLocalServiceScope(input.scope)) {
            assertProjectedProcessService(input);

            return defineLocalServiceResource(projectedProcessDefinition(input, defineService));
        }

        return defineLocalServiceResource({
            ...defineService(input),
            scope: input.scope
        });
    }

    return createLocalProcessServiceResource;
}
