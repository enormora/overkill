import { mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { CoveragePolicy, NormalizedConfig } from '../config/types.ts';
import { openConfiguredStorage } from './project-store.ts';
import type { StorageAdmission } from './storage-admission.ts';
import { isPathInside } from './path-containment.ts';

export type CoveragePaths = {
    readonly coverageDirectory: string;
    readonly projectRoot: string;
    readonly externalStoreRoot?: string | undefined;
    readonly rawDataDirectory: string;
};

export type CoveragePathRequest = {
    readonly coverage: CoveragePolicy;
    readonly projectRoot: string;
    readonly runtimeStateDir: string;
    readonly runId: string;
};

export function resolveCoveragePaths(request: CoveragePathRequest): CoveragePaths {
    const projectRoot = path.resolve(request.projectRoot);
    const runtimeStateRoot = path.resolve(projectRoot, request.runtimeStateDir);
    const coverageDirectory = request.coverage.outputDirectory ??
        path.join(runtimeStateRoot, 'runs', request.runId, 'coverage');
    const rawDataDirectory = request.coverage.outputDirectory === null
        ? path.join(coverageDirectory, 'raw')
        : path.join(coverageDirectory, 'raw', request.runId);

    const externalStoreRoot = request.coverage.outputDirectory === null && !isPathInside(projectRoot, runtimeStateRoot)
        ? runtimeStateRoot
        : undefined;
    return {
        coverageDirectory,
        projectRoot,
        rawDataDirectory,
        ...externalStoreRoot === undefined ? {} : { externalStoreRoot }
    };
}

type CoverageDirectoryOptions = { readonly recursive: true; };
export type CoveragePathRuntime = {
    readonly canonical: (target: string) => Promise<string>;
    readonly createDirectory: (target: string, options: CoverageDirectoryOptions) => Promise<unknown>;
};
export function createCoveragePathStorage(
    runtime: CoveragePathRuntime
): (paths: CoveragePaths) => Promise<CoveragePaths> {
    async function nearestExistingPath(candidate: string): Promise<string> {
        try {
            return await runtime.canonical(candidate);
        } catch (error: unknown) {
            const parentPath = path.dirname(candidate);

            if (parentPath === candidate) {
                throw error;
            }

            return await nearestExistingPath(parentPath);
        }
    }

    async function validateCreatedCoverageDirectory(projectRoot: string, coverageDirectory: string): Promise<void> {
        if (!isPathInside(projectRoot, await runtime.canonical(coverageDirectory))) {
            throw new Error('Coverage output directory resolves outside the project root.');
        }
    }

    async function assertCoveragePathInsideProject(projectRoot: string, coverageDirectory: string): Promise<void> {
        const existingAncestor = await nearestExistingPath(coverageDirectory);

        if (
            [ coverageDirectory, existingAncestor ].some(function escapesProject(candidate) {
                return !isPathInside(projectRoot, candidate);
            })
        ) {
            throw new Error('Coverage output directory must remain inside the project root.');
        }
    }

    return async function createCoveragePaths(paths: CoveragePaths): Promise<CoveragePaths> {
        const projectRoot = await runtime.canonical(paths.projectRoot);

        const allowedRoot = paths.externalStoreRoot ?? projectRoot;
        const canonicalRoot = paths.externalStoreRoot === undefined
            ? projectRoot
            : await nearestExistingPath(allowedRoot);
        if (!isPathInside(canonicalRoot, allowedRoot)) {
            throw new Error('Coverage store resolves outside its configured directory.');
        }
        await assertCoveragePathInsideProject(canonicalRoot, paths.coverageDirectory);
        await runtime.createDirectory(paths.rawDataDirectory, { recursive: true });
        await validateCreatedCoverageDirectory(await runtime.canonical(allowedRoot), paths.coverageDirectory);
        await validateCreatedCoverageDirectory(
            await runtime.canonical(paths.coverageDirectory),
            paths.rawDataDirectory
        );

        return { ...paths, projectRoot };
    };
}
export const createCoveragePaths = createCoveragePathStorage({ canonical: realpath, createDirectory: mkdir });

export function openCoverageStorage(
    config: NormalizedConfig,
    rawDataDirectory: string,
    run: string
): StorageAdmission | null {
    const { runtimeStateDir } = config;
    return typeof runtimeStateDir === 'string' && isPathInside(runtimeStateDir, rawDataDirectory)
        ? openConfiguredStorage(config, run)
        : null;
}
