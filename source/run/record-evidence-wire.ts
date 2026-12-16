import path from 'node:path';
import { match } from 'ts-pattern';
import { z } from 'zod/v4';
import { currentRunRecordVersion } from '../run-record-header.ts';
import { locateRecordedEvidence, recordEvidenceLocationSchema } from './record-evidence-location.ts';

type Fields = Readonly<Record<string, unknown>>;
type ProjectLocation = (value: unknown) => unknown;

function fields(value: unknown): Fields | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? { ...value } : null;
}

function projectPaths(record: Fields, keys: readonly string[], project: ProjectLocation): Fields {
    return Object.fromEntries(
        Object.entries(record).map(function projectField([ key, value ]) {
            return [ key, value !== null && keys.includes(key) ? project(value) : value ];
        })
    );
}

function projectEntries(value: unknown, project: (entry: Fields) => Fields): unknown {
    if (!Array.isArray(value)) {
        return value;
    }
    return value.map(function projectEntry(entry: unknown) {
        const record = fields(entry);
        return record === null ? entry : project(record);
    });
}

function projectCoverage(value: unknown, project: ProjectLocation): unknown {
    const coverage = fields(value);
    if (coverage === null) {
        return value;
    }
    const result = projectPaths(coverage, [ 'directory', 'rawDataDirectory' ], project);
    return Array.isArray(coverage.reports)
        ? {
            ...result,
            reports: projectEntries(coverage.reports, function projectReport(report) {
                return projectPaths(report, [ 'path' ], project);
            })
        }
        : result;
}

function projectBenchmarkProfiles(payload: Fields, project: ProjectLocation): Fields {
    const facts = fields(payload.facts);
    if (facts === null || !Array.isArray(facts.profiles)) {
        return payload;
    }
    const profiles = projectEntries(facts.profiles, function projectProfile(profile) {
        const outcome = fields(profile.outcome);
        return outcome === null ? profile : { ...profile, outcome: projectPaths(outcome, [ 'path' ], project) };
    });
    return { ...payload, facts: { ...facts, profiles } };
}

function projectAttachment(payload: Fields, project: ProjectLocation): Fields {
    const content = fields(payload.content);
    return content?.kind === 'file'
        ? { ...payload, content: projectPaths(content, [ 'path' ], project) }
        : payload;
}

function projectArtifactPayload(
    payload: Fields,
    project: ProjectLocation,
    projectConflict: (value: unknown) => unknown
): unknown {
    return match(payload.kind)
        .with('adapter', function projectAdapter() {
            return payload.adapter === 'overkill:benchmark-profiling'
                ? projectBenchmarkProfiles(payload, project)
                : payload;
        })
        .with('coverage', function () {
            return projectCoverage(payload, project);
        })
        .with('runtime-attachment', function () {
            return projectAttachment(payload, project);
        })
        .with('worker-crash', function () {
            return projectPaths(payload, [ 'coreDumpPath' ], project);
        })
        .with('hedged-conflict', function () {
            return {
                ...payload,
                authoritative: projectConflict(payload.authoritative),
                conflicting: projectConflict(payload.conflicting)
            };
        })
        .otherwise(function () {
            return payload;
        });
}

function projectArtifacts(artifacts: unknown, project: ProjectLocation): unknown {
    function projectConflict(value: unknown): unknown {
        const conflict = fields(value);
        return conflict === null
            ? value
            : { ...conflict, attachments: projectArtifacts(conflict.attachments, project) };
    }
    return projectEntries(artifacts, function projectArtifact(artifact) {
        const payload = fields(artifact.payload);
        return payload === null
            ? artifact
            : { ...artifact, payload: projectArtifactPayload(payload, project, projectConflict) };
    });
}

function projectLineage(lineage: unknown, project: ProjectLocation): unknown {
    return projectEntries(lineage, function projectEntry(entry) {
        return projectPaths(entry, [ 'path' ], project);
    });
}

function projectResult(value: unknown, project: ProjectLocation): unknown {
    const result = fields(value);
    return result !== null && Array.isArray(result.artifacts)
        ? { ...result, artifacts: projectArtifacts(result.artifacts, project) }
        : value;
}

function projectRecordEvidence(value: unknown, project: ProjectLocation): unknown {
    const record = fields(value);
    if (record?.version !== currentRunRecordVersion) {
        return value;
    }
    return {
        ...record,
        ...Object.hasOwn(record, 'coverage') ? { coverage: projectCoverage(record.coverage, project) } : {},
        ...Object.hasOwn(record, 'lineage') ? { lineage: projectLineage(record.lineage, project) } : {},
        result: projectResult(record.result, project)
    };
}

function encodeLocation(directory: string, projectRoot: string, file: unknown): unknown {
    return typeof file === 'string' ? locateRecordedEvidence(directory, projectRoot, file) : file;
}

export function encodeRecordEvidence(value: unknown, directory: string, projectRoot: string): unknown {
    return projectRecordEvidence(value, function encode(file) {
        return encodeLocation(directory, projectRoot, file);
    });
}

export function decodeRecordEvidence(value: unknown): unknown {
    return projectRecordEvidence(value, function decode(location) {
        const decoded = recordEvidenceLocationSchema.safeParse(location);
        return decoded.success ? decoded.data.path : { invalidEvidenceLocation: true };
    });
}

const artifactSourcesSchema = z.array(z.strictObject({
    projectRoot: z.string(),
    storeDirectory: z.string().nullable(),
    count: z.number().int().nonnegative()
}));
export type ArtifactSource = Readonly<z.output<typeof artifactSourcesSchema>[number]>;

function projectMergedArtifacts(
    artifacts: readonly unknown[],
    sources: readonly ArtifactSource[],
    directory: string
): readonly unknown[] {
    let offset = 0;
    return sources.flatMap(function projectSource(source) {
        const start = offset;
        offset += source.count;
        const root = source.storeDirectory ?? source.projectRoot;
        const external = source.storeDirectory !== null &&
            path.resolve(source.storeDirectory) !== path.resolve(directory);
        const projected = projectArtifacts(artifacts.slice(start, offset), function encode(file) {
            return external && typeof file === 'string'
                ? { kind: 'external', path: path.resolve(root, file) }
                : encodeLocation(directory, root, file);
        });
        return Array.isArray(projected) ? Array.from<unknown>(projected) : [];
    });
}

export function encodeMergedEvidence(value: unknown, directory: string): unknown {
    const record = fields(value);
    const result = fields(record?.result);
    if (
        record === null || result === null || !Array.isArray(result.artifacts) ||
        !Object.hasOwn(record, 'artifactSources')
    ) {
        return value;
    }
    const { artifactSources, ...retained } = record;
    const sources = artifactSourcesSchema.parse(artifactSources);
    return {
        ...retained,
        lineage: projectLineage(record.lineage, function (file) {
            return encodeLocation(directory, directory, file);
        }),
        result: { ...result, artifacts: projectMergedArtifacts(result.artifacts, sources, directory) }
    };
}
