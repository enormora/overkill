import { mkdir, mkdtempDisposable, readFile, readdir, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
    generateCoverageReports,
    type CoverageReportRequest,
    type CoverageReportResult
} from './coverage-reporting.ts';
import type { CoverageCollectionRuntime } from './coverage-collection.ts';
import { isPathInside } from './path-containment.ts';
import type { StorageAdmission } from './storage-admission.ts';

type CoverageWriter = Pick<StorageAdmission, 'directory' | 'write'>;
export type CoverageWorkspace = Pick<CoverageCollectionRuntime, 'report'> & {
    readonly nativeCapture: NonNullable<CoverageCollectionRuntime['nativeCapture']>;
    readonly remove: () => Promise<void>;
};

async function publishCoverageFiles(source: string, destination: string, writer: CoverageWriter): Promise<void> {
    const entries = await readdir(source, { withFileTypes: true });
    for (const entry of entries) {
        const from = path.join(source, entry.name);
        const to = path.join(destination, entry.name);
        if (entry.isDirectory()) {
            await publishCoverageFiles(from, to, writer);
        } else if (entry.isFile()) {
            await writer.write(to, await readFile(from));
        } else {
            throw new Error(`Invalid coverage output: ${from}`);
        }
    }
}

async function publishCoverageReports(
    request: CoverageReportRequest,
    directory: string,
    writer: CoverageWriter
): Promise<CoverageReportResult> {
    const result = await generateCoverageReports({ ...request, coverageDirectory: directory });
    if (result.reports.length === 0) {
        return result;
    }
    await publishCoverageFiles(directory, request.coverageDirectory, writer);
    return {
        ...result,
        reports: result.reports.map(function publishedReport(report) {
            return { ...report, path: path.join(request.coverageDirectory, path.relative(directory, report.path)) };
        })
    };
}

async function openCoverageWorkspace(store: string): Promise<Awaited<ReturnType<typeof mkdtempDisposable>>> {
    const temporaryRoot = await realpath(tmpdir());
    if (isPathInside(await realpath(store), temporaryRoot)) {
        throw new Error('The system temporary directory must be outside the project evidence store.');
    }
    return await mkdtempDisposable(path.join(temporaryRoot, 'overkill-coverage-'));
}

export async function createCoverageWorkspace(writer: CoverageWriter): Promise<CoverageWorkspace> {
    const workspace = await openCoverageWorkspace(writer.directory);
    const nativeData = path.join(workspace.path, 'raw');
    try {
        await mkdir(nativeData);
    } catch (error: unknown) {
        await workspace.remove();
        throw error;
    }
    return {
        nativeCapture: {
            directory: nativeData,
            async publish(destination: string) {
                await publishCoverageFiles(nativeData, destination, writer);
            }
        },
        async report(request: CoverageReportRequest) {
            return await publishCoverageReports(request, path.join(workspace.path, 'report'), writer);
        },
        remove: workspace.remove
    };
}
