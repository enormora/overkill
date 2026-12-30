import type { TranscriptView } from '../packages/simulation/transcript.entry-point.ts';
import type { WorkloadParameters } from '../test-backbone/workload-input.ts';
import { emptyTranscriptView } from '../transcript/http-transcript.ts';
import { resourceDefinitionApi } from './resource-definition.ts';
import type { Awaitable, EmptyResourceDependencies } from './resource-definition-shape.ts';
import type { ResourceDefinition } from './resource-definition-types.ts';
import type { EmptyResourceScenarioSlots } from './resource-scenario.ts';
import type { ResourceWorkload, ResourceWorkloadParser } from './resource-workload-types.ts';
import { assertTemporaryDirectoryFiles, type TemporaryDirectoryFiles } from './temporary-directory-files.ts';

export type TemporaryDirectoryHandle = {
    readonly path: string;
    readonly transcript: TranscriptView<never>;
};

export type TemporaryDirectoryStorage = {
    readonly createTemporaryDirectory: (resource: string, parentDirectory: string | null) => Awaitable<string>;
    readonly removeDirectory: (path: string) => Awaitable<void>;
    readonly writeFiles: (directory: string, files: TemporaryDirectoryFiles) => Awaitable<void>;
};

export type TemporaryDirectoryOptions = {
    readonly files: TemporaryDirectoryFiles;
    readonly parentDirectory?: string;
};

export type WorkloadTemporaryDirectoryOptions<Parameters extends WorkloadParameters> = {
    readonly files: (workload: ResourceWorkload<NoInfer<Parameters>>) => TemporaryDirectoryFiles;
    readonly parentDirectory?: string;
    readonly workload: ResourceWorkloadParser<Parameters>;
};

type AnyTemporaryDirectoryOptions = TemporaryDirectoryOptions | WorkloadTemporaryDirectoryOptions<WorkloadParameters>;

type IndependentDirectory<Name extends string> = ResourceDefinition<
    Name,
    TemporaryDirectoryHandle,
    EmptyResourceDependencies
>;
type WorkloadDirectory<Name extends string, Parameters extends WorkloadParameters> = ResourceDefinition<
    Name,
    TemporaryDirectoryHandle,
    EmptyResourceDependencies,
    TemporaryDirectoryHandle,
    EmptyResourceScenarioSlots,
    Parameters
>;

export type CreateTemporaryDirectoryResource = {
    <const Name extends string, Parameters extends WorkloadParameters>(
        name: Name,
        options: WorkloadTemporaryDirectoryOptions<Parameters>
    ): WorkloadDirectory<Name, Parameters>;
    <const Name extends string>(
        name: Name,
        ...configuration: readonly [] | readonly [TemporaryDirectoryOptions]
    ): IndependentDirectory<Name>;
};

type DirectoryLocation = {
    readonly name: string;
    readonly parentDirectory: string | null;
};

async function removeUnfinishedDirectory(
    storage: TemporaryDirectoryStorage,
    path: string,
    writeFailure: unknown
): Promise<never> {
    try {
        await storage.removeDirectory(path);
    } catch (error: unknown) {
        throw new AggregateError(
            [ writeFailure, error ],
            'Temporary directory preparation and removal failed.',
            { cause: error }
        );
    }
    throw writeFailure;
}

async function createDirectoryWithFiles(
    storage: TemporaryDirectoryStorage,
    location: DirectoryLocation,
    files: TemporaryDirectoryFiles
): Promise<TemporaryDirectoryHandle> {
    const path = await storage.createTemporaryDirectory(location.name, location.parentDirectory);

    try {
        await storage.writeFiles(path, files);
    } catch (error: unknown) {
        return await removeUnfinishedDirectory(storage, path, error);
    }

    return Object.freeze({ path, transcript: emptyTranscriptView() });
}

function defineWorkloadDirectory(
    storage: TemporaryDirectoryStorage,
    name: string,
    options: WorkloadTemporaryDirectoryOptions<WorkloadParameters>
): WorkloadDirectory<string, WorkloadParameters> {
    const location = { name, parentDirectory: options.parentDirectory ?? null };

    return resourceDefinitionApi.defineResource({
        name,
        scope: 'per-case',
        requirements: [],
        workload: options.workload,
        async acquire(context) {
            context.signal.throwIfAborted();
            const files = options.files(context.workload);
            assertTemporaryDirectoryFiles(files);

            return await createDirectoryWithFiles(storage, location, files);
        },
        async dispose(handle) {
            await storage.removeDirectory(handle.path);
        }
    });
}

function defineIndependentDirectory(
    storage: TemporaryDirectoryStorage,
    name: string,
    options: TemporaryDirectoryOptions
): IndependentDirectory<string> {
    const location = { name, parentDirectory: options.parentDirectory ?? null };
    assertTemporaryDirectoryFiles(options.files);

    return resourceDefinitionApi.defineResource({
        name,
        scope: 'per-case',
        requirements: [],
        async acquire(context) {
            context.signal.throwIfAborted();

            return await createDirectoryWithFiles(storage, location, options.files);
        },
        async dispose(handle) {
            await storage.removeDirectory(handle.path);
        }
    });
}

function hasWorkloadParser(
    options: AnyTemporaryDirectoryOptions
): options is WorkloadTemporaryDirectoryOptions<WorkloadParameters> {
    return Object.hasOwn(options, 'workload');
}

export function temporaryDirectoryAuthoring(storage: TemporaryDirectoryStorage): CreateTemporaryDirectoryResource {
    function createTemporaryDirectoryResource<const Name extends string, Parameters extends WorkloadParameters>(
        name: Name,
        options: WorkloadTemporaryDirectoryOptions<Parameters>
    ): WorkloadDirectory<Name, Parameters>;
    function createTemporaryDirectoryResource<const Name extends string>(
        name: Name,
        ...configuration: readonly [] | readonly [TemporaryDirectoryOptions]
    ): IndependentDirectory<Name>;
    function createTemporaryDirectoryResource(
        name: string,
        ...configuration: readonly [] | readonly [AnyTemporaryDirectoryOptions]
    ): unknown {
        const [ options = { files: {} } ] = configuration;

        return hasWorkloadParser(options)
            ? defineWorkloadDirectory(storage, name, options)
            : defineIndependentDirectory(storage, name, options);
    }

    return createTemporaryDirectoryResource;
}
