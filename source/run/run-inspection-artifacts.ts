import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { isPathInside } from './path-containment.ts';
import { HistoryReadError } from './history-state-error.ts';
import type { DetailedInspectionRecord } from './merge-results-schema.ts';
import type { RunRecordArtifact } from './run-record-outcomes.ts';
import type { RunInspectionArtifact } from './run-inspection-types.ts';

type ArtifactTarget = { readonly path: string; readonly kind: 'directory' | 'file'; };
type ArtifactFileAccess = {
    readonly realpath: (file: string) => Promise<string>;
    readonly stat: (file: string) => Promise<{ readonly isDirectory: () => boolean; readonly isFile: () => boolean; }>;
};
type StoreLocation = {
    readonly directory: string;
    readonly canonical: string;
    readonly files: ArtifactFileAccess;
};
type ArtifactInspection = {
    readonly directory: string;
    readonly record: DetailedInspectionRecord;
    readonly artifacts: readonly { readonly artifact: RunRecordArtifact; readonly ordinal: number; }[];
};

function referenceExternalFile(file: string | null): readonly ArtifactTarget[] {
    return file === null ? [] : [ { path: file, kind: 'file' } ];
}

export function listArtifactTargets(artifact: RunRecordArtifact): readonly ArtifactTarget[] {
    const { payload } = artifact;
    if (payload.kind === 'runtime-attachment') {
        return referenceExternalFile(payload.content.kind === 'file' ? payload.content.path : null);
    }
    if (payload.kind === 'coverage') {
        return [
            { path: payload.directory, kind: 'directory' },
            { path: payload.rawDataDirectory, kind: 'directory' },
            ...payload.reports.map(function reportFile(report): ArtifactTarget {
                return { path: report.path, kind: 'file' };
            })
        ];
    }
    if (payload.kind === 'worker-crash') {
        return referenceExternalFile(payload.coreDumpPath);
    }
    if (payload.kind === 'hedged-conflict') {
        return [ ...payload.authoritative.attachments, ...payload.conflicting.attachments ]
            .flatMap(listArtifactTargets);
    }
    return [];
}

async function matchesArtifactKind(
    files: ArtifactFileAccess,
    file: string,
    kind: ArtifactTarget['kind']
): Promise<boolean> {
    const metadata = await files.stat(file);
    return kind === 'directory' ? metadata.isDirectory() : metadata.isFile();
}

async function isAvailableTarget(
    store: StoreLocation,
    candidate: string,
    kind: ArtifactTarget['kind']
): Promise<boolean> {
    const canonical = await store.files.realpath(candidate);
    return isPathInside(store.canonical, canonical) && await matchesArtifactKind(store.files, canonical, kind);
}

async function canInspectTarget(
    store: StoreLocation,
    candidate: string,
    kind: ArtifactTarget['kind']
): Promise<boolean> {
    try {
        return await isAvailableTarget(store, candidate, kind);
    } catch {
        return false;
    }
}

async function classifyFileAvailability(
    store: StoreLocation,
    projectRoot: string | null,
    target: ArtifactTarget
): Promise<'available' | 'unavailable'> {
    if (projectRoot === null || !path.isAbsolute(projectRoot)) {
        return 'unavailable';
    }
    const candidate = path.resolve(projectRoot, target.path);
    if (!isPathInside(store.directory, candidate) && !isPathInside(store.canonical, candidate)) {
        return 'unavailable';
    }
    const exists = await canInspectTarget(store, candidate, target.kind);
    return exists ? 'available' : 'unavailable';
}

function classifyArtifactAvailability(
    artifact: RunRecordArtifact,
    files: RunInspectionArtifact['files']
): RunInspectionArtifact['availability'] {
    const { payload } = artifact;
    if (payload.kind === 'runtime-attachment' && payload.content.kind === 'omitted') {
        return 'not-recorded';
    }
    const unavailable = files.some(function missing(file) {
        return file.availability === 'unavailable';
    });
    return unavailable ? 'unavailable' : 'available';
}

async function inspectArtifact(
    store: StoreLocation,
    projectRoot: string | null,
    artifact: RunRecordArtifact
): Promise<RunInspectionArtifact> {
    const files: RunInspectionArtifact['files'][number][] = [];
    for (const target of listArtifactTargets(artifact)) {
        files.push({ path: target.path, availability: await classifyFileAvailability(store, projectRoot, target) });
    }
    return { artifact, availability: classifyArtifactAvailability(artifact, files), files };
}

function readArtifactRoots(record: DetailedInspectionRecord): readonly string[] {
    if (record.kind !== 'merged' || record.artifactSources === null) {
        return [];
    }
    return record.artifactSources.flatMap(function sourceRoots(source) {
        return Array.from({ length: source.count }, function projectRoot() {
            return source.projectRoot;
        });
    });
}

function readRecordedProjectRoot(record: DetailedInspectionRecord): string | null {
    if (record.kind === 'merged' && record.lineage.length > 1) {
        return null;
    }
    return record.facts?.environment.projectRoot ?? null;
}

async function resolveArtifactRoot(files: ArtifactFileAccess, directory: string, runId: string): Promise<string> {
    try {
        return await files.realpath(directory);
    } catch (error: unknown) {
        throw new HistoryReadError(`Cannot read artifacts for run ${runId}.`, { cause: error }, 'unreadable');
    }
}

export async function inspectStoredArtifacts(
    input: ArtifactInspection,
    files: ArtifactFileAccess
): Promise<readonly RunInspectionArtifact[]> {
    const { directory, record, artifacts } = input;
    if (artifacts.length === 0) {
        return [];
    }
    const canonical = await resolveArtifactRoot(files, directory, record.id);
    const roots = readArtifactRoots(record);
    const fallback = readRecordedProjectRoot(record);
    const inspected: RunInspectionArtifact[] = [];
    for (const { artifact, ordinal } of artifacts) {
        inspected.push(await inspectArtifact({ directory, canonical, files }, roots.at(ordinal) ?? fallback, artifact));
    }
    return inspected;
}

export async function inspectRunArtifacts(
    directory: string,
    record: DetailedInspectionRecord,
    artifacts: ArtifactInspection['artifacts']
): Promise<readonly RunInspectionArtifact[]> {
    return await inspectStoredArtifacts({ directory, record, artifacts }, { realpath, stat });
}
