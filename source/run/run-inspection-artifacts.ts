import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { currentRunRecordVersion, type RunRecordVersion } from '../run-record-header.ts';
import { describeEvidenceLocation, listArtifactTargets, type ArtifactTarget } from './inspection-artifact-targets.ts';
import { isPathInside } from './path-containment.ts';
import { HistoryReadError } from './history-state-error.ts';
import type { DetailedInspectionRecord } from './merge-results-schema.ts';
import type { RunRecordArtifact } from './run-record-outcomes.ts';
import { readPrunedEvidencePaths } from './storage-ledger-store.ts';
import type { RunInspectionArtifact } from './run-inspection-types.ts';

type ArtifactFileAccess = {
    readonly realpath: (file: string) => Promise<string>;
    readonly stat: (file: string) => Promise<{ readonly isDirectory: () => boolean; readonly isFile: () => boolean; }>;
};
type StoreLocation = {
    readonly directory: string;
    readonly canonical: string;
    readonly files: ArtifactFileAccess;
    readonly pruned: ReadonlySet<string>;
};
type ArtifactInspection = {
    readonly directory: string;
    readonly record: DetailedInspectionRecord;
    readonly artifacts: readonly { readonly artifact: RunRecordArtifact; readonly ordinal: number; }[];
};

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

function candidateEvidencePath(
    store: StoreLocation,
    projectRoot: string | null,
    target: ArtifactTarget
): string | null {
    if (projectRoot === null || !path.isAbsolute(projectRoot)) {
        return null;
    }
    const candidate = path.resolve(projectRoot, target.path);
    return isPathInside(store.directory, candidate) || isPathInside(store.canonical, candidate) ? candidate : null;
}

function resolvePortableTarget(directory: string, file: string): string | null {
    const location = describeEvidenceLocation(file, currentRunRecordVersion);
    return location?.kind === 'store-relative' ? path.resolve(directory, file) : null;
}

function hasPrunedDescendant(store: StoreLocation, relative: string, target: ArtifactTarget): boolean {
    return target.kind === 'directory' && Array.from(store.pruned).some(function isDescendant(file) {
        return file.startsWith(relative + path.sep);
    });
}

type FileAvailability = 'available' | 'pruned' | 'unavailable';

async function classifyPortableAvailability(store: StoreLocation, target: ArtifactTarget): Promise<FileAvailability> {
    const candidate = resolvePortableTarget(store.canonical, target.path);
    if (candidate === null) {
        return 'unavailable';
    }
    const relative = path.relative(store.canonical, candidate);
    if (hasPrunedDescendant(store, relative, target)) {
        return 'pruned';
    }
    if (await canInspectTarget(store, candidate, target.kind)) {
        return 'available';
    }
    return store.pruned.has(relative) ? 'pruned' : 'unavailable';
}

async function classifyFileAvailability(
    store: StoreLocation,
    projectRoot: string | null,
    target: ArtifactTarget,
    portable: boolean
): Promise<FileAvailability> {
    if (portable) {
        return await classifyPortableAvailability(store, target);
    }
    const candidate = candidateEvidencePath(store, projectRoot, target);
    return candidate !== null && await canInspectTarget(store, candidate, target.kind) ? 'available' : 'unavailable';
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
    if (unavailable) {
        return 'unavailable';
    }
    const pruned = files.some(function isPruned(file) {
        return file.availability === 'pruned';
    });
    return pruned ? 'pruned' : 'available';
}

async function inspectArtifact(
    store: StoreLocation,
    projectRoot: string | null,
    artifact: RunRecordArtifact,
    version: RunRecordVersion
): Promise<RunInspectionArtifact> {
    const files: RunInspectionArtifact['files'][number][] = [];
    for (const target of listArtifactTargets(artifact)) {
        files.push({
            path: target.path,
            location: describeEvidenceLocation(target.path, version),
            availability: await classifyFileAvailability(
                store,
                projectRoot,
                target,
                version === currentRunRecordVersion
            )
        });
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
    files: ArtifactFileAccess,
    pruned: ReadonlySet<string> = new Set()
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
        inspected.push(
            await inspectArtifact(
                { directory, canonical, files, pruned },
                roots.at(ordinal) ?? fallback,
                artifact,
                record.version
            )
        );
    }
    return inspected;
}

export async function inspectRunArtifacts(
    directory: string,
    record: DetailedInspectionRecord,
    artifacts: ArtifactInspection['artifacts']
): Promise<readonly RunInspectionArtifact[]> {
    const pruned = await readPrunedEvidencePaths(directory);
    return await inspectStoredArtifacts({ directory, record, artifacts }, { realpath, stat }, pruned);
}
