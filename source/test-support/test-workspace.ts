import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createTestFacade, type AuthoringControls, type TestFacade, type TestScope } from '@overkill-dev/test';
import {
    createTemporaryDirectoryResource,
    type ResourceDefinition,
    defineResource
} from '@overkill-dev/test/resources';

const temporaryDirectory = createTemporaryDirectoryResource('temporary directory');

export const testWorkspace: ResourceDefinition<
    'isolated test workspace',
    string,
    { readonly temporaryDirectory: typeof temporaryDirectory; }
> = defineResource({
    name: 'isolated test workspace',
    scope: 'per-case',
    requirements: [],
    dependencies: { temporaryDirectory },
    async acquire(context) {
        return await realpath(context.dependencies.temporaryDirectory.path);
    },
    dispose: null
});

export const checkoutWorkspace: ResourceDefinition<
    'isolated checkout workspace',
    string,
    Readonly<Record<PropertyKey, never>>
> = defineResource({
    name: 'isolated checkout workspace',
    scope: 'per-case',
    requirements: [],
    async acquire() {
        const parent = resolve('target/test-workspaces');
        await mkdir(parent, { recursive: true });
        return await mkdtemp(join(parent, 'case-'));
    },
    async dispose(directory) {
        await rm(directory, { recursive: true, force: true });
    }
});

export type WorkspaceTestScope = TestScope & { readonly resources: { readonly workspace: string; }; };

export const workspaceTests: TestFacade<AuthoringControls, WorkspaceTestScope> = createTestFacade({
    resources: { workspace: testWorkspace }
});

export type WorkspaceCleanup = TestScope['cleanup'];

export async function openTestWorkspace(cleanup: WorkspaceCleanup): Promise<string> {
    const directory = await mkdtemp(join(tmpdir(), 'overkill-test-workspace-'));
    cleanup(async function removeWorkspace() {
        await rm(directory, { force: true, recursive: true });
    });
    return await realpath(directory);
}
