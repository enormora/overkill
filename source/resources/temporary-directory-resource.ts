import type { TranscriptView } from '../packages/simulation/transcript.entry-point.ts';
import { emptyTranscriptView } from '../transcript/http-transcript.ts';
import { resourceDefinitionApi } from './resource-definition.ts';
import type { Awaitable, EmptyResourceDependencies } from './resource-definition-shape.ts';
import type { ResourceDefinition } from './resource-definition-types.ts';

export type TemporaryDirectoryHandle = {
    readonly path: string;
    readonly transcript: TranscriptView<never>;
};

export type TemporaryDirectoryStorage = {
    readonly createTemporaryDirectory: (resource: string) => Awaitable<string>;
    readonly removeDirectory: (path: string) => Awaitable<void>;
};

export type CreateTemporaryDirectoryResource = <const Name extends string>(
    name: Name
) => ResourceDefinition<Name, TemporaryDirectoryHandle, EmptyResourceDependencies>;

export function createTemporaryDirectoryResource<const Name extends string>(
    dependencies: TemporaryDirectoryStorage,
    name: Name
): ResourceDefinition<Name, TemporaryDirectoryHandle, EmptyResourceDependencies> {
    return resourceDefinitionApi.defineResource({
        name,
        scope: 'per-case',
        requirements: [],
        async acquire(context) {
            context.signal.throwIfAborted();

            return Object.freeze({
                path: await dependencies.createTemporaryDirectory(name),
                transcript: emptyTranscriptView()
            });
        },
        async dispose(handle) {
            await dependencies.removeDirectory(handle.path);
        }
    });
}
