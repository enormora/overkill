import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { StorageAdmission } from './storage-admission.ts';
import { generateCoverageReports } from './coverage-reporting.ts';
import { createCoveragePaths } from './coverage-paths.ts';
import { createCoverageProfiler } from './coverage-profiler.ts';
import {
    createCoverageCollection,
    type CoverageCollectionRuntime,
    type CoverageSession,
    type CoverageSessionRequest
} from './coverage-collection.ts';
import { createCoverageWorkspace, type CoverageWorkspace } from './coverage-workspace.ts';

function coverageRuntime(
    storage: StorageAdmission | null,
    workspace: CoverageWorkspace | null
): CoverageCollectionRuntime {
    return {
        nativeCapture: workspace?.nativeCapture ?? null,
        environment: Reflect.get(process, 'env'),
        createPaths: createCoveragePaths,
        createProfiler: createCoverageProfiler,
        report: workspace?.report ?? generateCoverageReports,
        async write(paths, coverage) {
            const file = path.join(paths.rawDataDirectory, `coverage-${process.pid}-in-process.json`);
            const content = JSON.stringify({ result: coverage.result, timestamp: Date.now() });
            if (storage === null) {
                await writeFile(file, content, 'utf8');
            } else {
                await storage.write(file, content);
            }
        }
    };
}

export async function createCoverageSession(
    request: CoverageSessionRequest,
    storage: StorageAdmission | null
): Promise<CoverageSession> {
    const workspace = storage === null ? null : await createCoverageWorkspace(storage);
    try {
        const session = await createCoverageCollection(request, coverageRuntime(storage, workspace));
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
