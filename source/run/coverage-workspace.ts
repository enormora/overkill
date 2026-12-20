import path from 'node:path';
import type { CoverageReportRequest, CoverageReportResult } from './coverage-reporting.ts';
import type { CoverageCollectionRuntime } from './coverage-collection.ts';
import { isPathInside } from './path-containment.ts';
import type { StorageAdmission } from './storage-admission.ts';

export type CoverageStorage = Pick<StorageAdmission, 'directory' | 'write'>;
export type CoverageWorkspace = Pick<CoverageCollectionRuntime, 'report'> & {
    readonly nativeCapture: NonNullable<CoverageCollectionRuntime['nativeCapture']>;
    readonly remove: () => Promise<void>;
};
type WorkspaceDirectory = {
    readonly path: string;
    readonly remove: () => Promise<void>;
};
type WorkspaceEntry = {
    readonly name: string;
    readonly isDirectory: () => boolean;
    readonly isFile: () => boolean;
};
export type CoverageWorkspaceRuntime = {
    readonly allocateDirectory: (prefix: string) => Promise<WorkspaceDirectory>;
    readonly canonicalPath: (location: string) => Promise<string>;
    readonly createDirectory: (directory: string) => Promise<unknown>;
    readonly listEntries: (directory: string) => Promise<readonly WorkspaceEntry[]>;
    readonly read: (file: string) => Promise<Uint8Array>;
    readonly render: CoverageCollectionRuntime['report'];
    readonly temporaryRoot: () => string;
};
type CoveragePublication = {
    readonly writer: CoverageStorage;
    readonly runtime: CoverageWorkspaceRuntime;
};

async function publishCoverageFiles(
    source: string,
    destination: string,
    publication: CoveragePublication
): Promise<void> {
    const { writer, runtime } = publication;
    const entries = await runtime.listEntries(source);
    for (const entry of entries) {
        const from = path.join(source, entry.name);
        const to = path.join(destination, entry.name);
        if (entry.isDirectory()) {
            await publishCoverageFiles(from, to, publication);
        } else if (entry.isFile()) {
            await writer.write(to, await runtime.read(from));
        } else {
            throw new Error(`Invalid coverage output: ${from}`);
        }
    }
}

async function publishCoverageReports(
    request: CoverageReportRequest,
    directory: string,
    publication: CoveragePublication
): Promise<CoverageReportResult> {
    const result = await publication.runtime.render({ ...request, coverageDirectory: directory });
    if (result.reports.length === 0) {
        return result;
    }
    await publishCoverageFiles(directory, request.coverageDirectory, publication);
    return {
        ...result,
        reports: result.reports.map(function publishedReport(report) {
            return { ...report, path: path.join(request.coverageDirectory, path.relative(directory, report.path)) };
        })
    };
}

async function openCoverageWorkspace(store: string, runtime: CoverageWorkspaceRuntime): Promise<WorkspaceDirectory> {
    const temporaryRoot = await runtime.canonicalPath(runtime.temporaryRoot());
    if (isPathInside(await runtime.canonicalPath(store), temporaryRoot)) {
        throw new Error('The system temporary directory must be outside the project evidence store.');
    }
    return await runtime.allocateDirectory(path.join(temporaryRoot, 'overkill-coverage-'));
}

export async function createCoverageWorkspace(
    writer: CoverageStorage,
    runtime: CoverageWorkspaceRuntime
): Promise<CoverageWorkspace> {
    const publication = { writer, runtime };
    const workspace = await openCoverageWorkspace(writer.directory, runtime);
    const nativeData = path.join(workspace.path, 'raw');
    try {
        await runtime.createDirectory(nativeData);
    } catch (error: unknown) {
        await workspace.remove();
        throw error;
    }
    return {
        nativeCapture: {
            directory: nativeData,
            async publish(destination: string) {
                await publishCoverageFiles(nativeData, destination, publication);
            }
        },
        async report(request: CoverageReportRequest) {
            return await publishCoverageReports(request, path.join(workspace.path, 'report'), publication);
        },
        remove: workspace.remove
    };
}
