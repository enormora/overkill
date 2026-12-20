import { readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Except } from 'type-fest';
import type { NormalizedConfig } from '../config/types.ts';
import { currentRunIdentity, withRunnerInfrastructure } from '../execution-ownership.ts';
import {
    hasFileError,
    inspectStorePath,
    resolveProjectStoreLocation,
    type ProjectStoreLocation
} from './project-store-location.ts';
import { readStoredCheckout, recordRunOrigin } from './run-origin.ts';
import { createNodeStorageAdmission, storeControlFiles, type StorageAdmission } from './storage-admission.ts';
import { RunCollectionError } from './run-errors.ts';

type ProjectStoreAccess = {
    readonly checkout: (directory: string) => Promise<string | null>;
    readonly projectRoot: () => Promise<string>;
    readonly readDirectory: () => Promise<string>;
    readonly writeDirectory: () => Promise<string>;
};

const markerName = 'project-namespace.json';
const files = storeControlFiles;

async function validateGitStoreDirectories(directory: string): Promise<void> {
    for (const target of [ path.dirname(directory), directory ]) {
        const status = await inspectStorePath(target);
        if (status !== null && !status.isDirectory()) {
            throw new Error(`Invalid shared store directory: ${target}`);
        }
    }
}

async function validateSharedStoreEntries(directory: string): Promise<void> {
    for (const name of [ 'runs', 'history', 'active-runs', 'witnesses', 'corpus', 'mutation' ]) {
        const target = path.join(directory, name);
        const status = await inspectStorePath(target);
        if (status?.isSymbolicLink() === true) {
            throw new Error(`Shared store entry is a symbolic link: ${target}`);
        }
    }
}

async function readStoreEntries(directory: string): Promise<readonly string[]> {
    try {
        return await readdir(directory);
    } catch (error: unknown) {
        if (hasFileError(error, 'ENOENT')) {
            return [];
        }
        throw error;
    }
}

async function readNamespaceMarker(directory: string, marker: string): Promise<string | null> {
    const entries = await readStoreEntries(directory);
    const contents = entries.length === 0 ? null : await files.read(marker);
    if (
        contents === null && entries.some(function containsEvidence(entry) {
            return !entry.startsWith(`${markerName}.`) || !entry.endsWith('.tmp');
        })
    ) {
        throw new Error(`Shared store has evidence without a project namespace: ${directory}`);
    }
    return contents;
}

async function initializeNamespace(marker: string, content: string): Promise<string> {
    try {
        await files.create(marker, content);
    } catch (error: unknown) {
        if (!hasFileError(error, 'EEXIST')) {
            throw error;
        }
    }
    const published = await files.read(marker);
    if (published === null) {
        throw new Error(`Shared store lost its project namespace: ${marker}`);
    }
    return published;
}

async function readPublishedNamespace(marker: string): Promise<string | null> {
    const status = await inspectStorePath(marker);
    if (status !== null && !status.isFile()) {
        throw new Error(`Invalid project namespace marker: ${marker}`);
    }
    return await files.read(marker);
}

async function readStoreMarker(location: ProjectStoreLocation, writing: boolean): Promise<string | null> {
    const { directory, namespace } = location;
    const marker = path.join(directory, markerName);
    const contents = await readPublishedNamespace(marker);
    if (contents !== null || namespace === null) {
        return contents;
    }
    const published = await readNamespaceMarker(directory, marker);
    return writing && published === null
        ? await initializeNamespace(marker, JSON.stringify({ version: 1, namespace }))
        : published;
}

async function checkNamespace(location: ProjectStoreLocation, contents: string): Promise<string> {
    const { directory, namespace } = location;
    if (namespace === null || !isDeepStrictEqual(JSON.parse(contents), { version: 1, namespace })) {
        throw new Error(`Project namespace does not match the store at ${directory}`);
    }
    return namespace.kind === 'named-custom' ? await realpath(directory) : directory;
}

async function validateLocation(location: ProjectStoreLocation, writing: boolean): Promise<string> {
    const { commonDirectory, directory, namespace } = location;
    if (commonDirectory !== null) {
        await validateGitStoreDirectories(directory);
    }
    if (namespace !== null) {
        await validateSharedStoreEntries(directory);
    }
    const contents = await readStoreMarker(location, writing);
    if (contents === null) {
        return directory;
    }
    return await checkNamespace(location, contents);
}

const boundStore = Symbol('bound project store');

type StorePolicy = Pick<NormalizedConfig, 'runtimeStateDir' | 'storageProjectRoot'> & {
    readonly [boundStore]?: ProjectStoreAccess;
};

async function readBoundCheckout(directory: string, root: string): Promise<string | null> {
    return await withRunnerInfrastructure(async function () {
        try {
            return await readStoredCheckout(directory, root);
        } catch (error: unknown) {
            throw new RunCollectionError('Cannot read checkout history identity.', { cause: error }, 'runtime-state');
        }
    });
}

export function createProjectStoreAccess(cwd: string, config: StorePolicy): ProjectStoreAccess {
    let location: Promise<ProjectStoreLocation> | null = null;
    async function selectLocation(): Promise<ProjectStoreLocation> {
        if (location === null) {
            location = resolveProjectStoreLocation(cwd, config.storageProjectRoot ?? null, config.runtimeStateDir);
        }
        return await location;
    }
    async function open(writing: boolean): Promise<string> {
        return await withRunnerInfrastructure(async function openProjectStore() {
            try {
                return await validateLocation(await selectLocation(), writing);
            } catch (error: unknown) {
                const message = error instanceof Error ? error.message : String(error);
                throw new RunCollectionError(
                    `Cannot access project store. Set runtimeStateDir to select storage explicitly. ${message}`,
                    { cause: error },
                    'runtime-state'
                );
            }
        });
    }
    async function readCheckout(directory: string): Promise<string | null> {
        const selected = await selectLocation();
        return await readBoundCheckout(directory, selected.projectRoot);
    }
    let checkout: Promise<string | null> | null = null;
    return {
        async checkout(directory) {
            checkout = checkout ?? readCheckout(directory);
            return await checkout;
        },
        async projectRoot() {
            const selected = await selectLocation();
            return selected.projectRoot;
        },
        async readDirectory() {
            return await open(false);
        },
        async writeDirectory() {
            return await open(true);
        }
    };
}

export async function resolveStoredConfig<Config extends StorePolicy>(
    cwd: string,
    config: Config,
    mode: 'read' | 'write'
): Promise<Except<Config, 'runtimeStateDir'> & { readonly runtimeStateDir: string; }> {
    const store = config[boundStore] ?? createProjectStoreAccess(cwd, config);
    const runtimeStateDir = mode === 'read' ? await store.readDirectory() : await store.writeDirectory();
    return { ...config, runtimeStateDir, [boundStore]: store };
}

export async function resolveStoreProjectRoot(cwd: string, config: StorePolicy): Promise<string> {
    return await (config[boundStore] ?? createProjectStoreAccess(cwd, config)).projectRoot();
}

export async function captureStoredRunOrigin(
    directory: string,
    cwd: string,
    config: StorePolicy
): Promise<Awaited<ReturnType<typeof recordRunOrigin>> | null> {
    const store = config[boundStore];
    return store === undefined ? null : await recordRunOrigin(directory, await store.projectRoot(), cwd);
}

export async function resolveStoredCheckout(
    directory: string,
    root: string,
    config: StorePolicy
): Promise<string | null> {
    return await (config[boundStore]?.checkout(directory) ?? readBoundCheckout(directory, root));
}

export function openConfiguredStorage(
    config: Pick<NormalizedConfig, 'history' | 'runtimeStateDir'> & StorePolicy,
    run: string | null
): StorageAdmission | null {
    if (config[boundStore] === undefined || typeof config.runtimeStateDir !== 'string') {
        return null;
    }
    return createNodeStorageAdmission(config.runtimeStateDir, config.history, run);
}

export function openCurrentRunStorage(
    config: Pick<NormalizedConfig, 'history' | 'runtimeStateDir'> & StorePolicy
): StorageAdmission | null {
    return openConfiguredStorage(config, currentRunIdentity()?.id ?? null);
}
