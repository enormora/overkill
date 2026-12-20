import { mkdir, mkdtempDisposable, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { generateCoverageReports } from './coverage-reporting.ts';
import { createCoveragePaths } from './coverage-paths.ts';
import { createCoverageProfiler } from './coverage-profiler.ts';
import {
    createCoverageCollection,
    type CoverageCollectionRuntime,
    type CoverageSession,
    type CoverageSessionRequest
} from './coverage-collection.ts';
import {
    createCoverageWorkspace,
    type CoverageStorage,
    type CoverageWorkspace,
    type CoverageWorkspaceRuntime
} from './coverage-workspace.ts';

export type CoverageSessionRuntime =
    Pick<
        CoverageCollectionRuntime,
        'createPaths' | 'createProfiler' | 'environment' | 'report'
    > &
    {
        readonly createWorkspace: (storage: CoverageStorage) => Promise<CoverageWorkspace>;
        readonly writeRaw: (file: string, content: string) => Promise<void>;
        readonly now: () => number;
        readonly pid: number;
    };

function coverageRuntime(
    storage: CoverageStorage | null,
    workspace: CoverageWorkspace | null,
    runtime: CoverageSessionRuntime
): CoverageCollectionRuntime {
    const write = storage === null ? runtime.writeRaw : storage.write;
    const { environment, createPaths, createProfiler } = runtime;
    return {
        environment,
        createPaths,
        createProfiler,
        nativeCapture: workspace === null ? null : workspace.nativeCapture,
        report: workspace === null ? runtime.report : workspace.report,
        async write(paths, coverage) {
            const file = path.join(paths.rawDataDirectory, `coverage-${runtime.pid}-in-process.json`);
            const content = JSON.stringify({ result: coverage.result, timestamp: runtime.now() });
            await write(file, content);
        }
    };
}

export async function openCoverageStorageSession(
    request: CoverageSessionRequest,
    storage: CoverageStorage | null,
    runtime: CoverageSessionRuntime
): Promise<CoverageSession> {
    const workspace = storage === null ? null : await runtime.createWorkspace(storage);
    try {
        const session = await createCoverageCollection(request, coverageRuntime(storage, workspace, runtime));
        return {
            ...session,
            async dispose() {
                try {
                    await session.dispose();
                } finally {
                    await workspace?.remove();
                }
            }
        };
    } catch (error: unknown) {
        await workspace?.remove();
        throw error;
    }
}

const workspaceRuntime: CoverageWorkspaceRuntime = {
    allocateDirectory: mkdtempDisposable,
    canonicalPath: realpath,
    createDirectory: mkdir,
    async listEntries(directory) {
        return await readdir(directory, { withFileTypes: true });
    },
    read: readFile,
    render: generateCoverageReports,
    temporaryRoot: tmpdir
};

export async function createCoverageSession(
    request: CoverageSessionRequest,
    storage: CoverageStorage | null
): Promise<CoverageSession> {
    return await openCoverageStorageSession(request, storage, {
        environment: Reflect.get(process, 'env'),
        createPaths: createCoveragePaths,
        createProfiler: createCoverageProfiler,
        report: generateCoverageReports,
        async createWorkspace(writer) {
            return await createCoverageWorkspace(writer, workspaceRuntime);
        },
        async writeRaw(file, content) {
            await writeFile(file, content, 'utf8');
        },
        now: Date.now,
        pid: process.pid
    });
}
