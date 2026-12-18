import { match } from 'ts-pattern';
import { currentRunRecordVersion, type RunRecordVersion } from '../run-record-header.ts';
import { decodeBenchmarkProfileReport } from './benchmark-profile-report.ts';
import { isStoreRelativePath, type RecordEvidenceLocation } from './record-evidence-location.ts';
import type { RunRecordArtifact } from './run-record-outcomes.ts';

export type ArtifactTarget = { readonly path: string; readonly kind: 'directory' | 'file'; };

function referenceExternalFile(file: string | null): readonly ArtifactTarget[] {
    return file === null ? [] : [ { path: file, kind: 'file' } ];
}

type CoveragePayload = Extract<RunRecordArtifact['payload'], { readonly kind: 'coverage'; }>;

function coverageTargets(payload: CoveragePayload): readonly ArtifactTarget[] {
    return [
        { path: payload.directory, kind: 'directory' },
        { path: payload.rawDataDirectory, kind: 'directory' },
        ...payload.reports.map(function reportFile(report): ArtifactTarget {
            return { path: report.path, kind: 'file' };
        })
    ];
}

export function listArtifactTargets(artifact: RunRecordArtifact): readonly ArtifactTarget[] {
    return match(artifact.payload)
        .with(
            { kind: 'runtime-attachment', content: { kind: 'file' } },
            function (payload) {
                return referenceExternalFile(payload.content.path);
            }
        )
        .with({ kind: 'coverage' }, coverageTargets)
        .with({ kind: 'worker-crash' }, function (payload) {
            return referenceExternalFile(payload.coreDumpPath);
        })
        .with({ kind: 'hedged-conflict' }, function (payload) {
            return [
                ...payload.authoritative.attachments,
                ...payload.conflicting.attachments
            ]
                .flatMap(listArtifactTargets);
        })
        .otherwise(function (payload) {
            return decodeBenchmarkProfileReport(payload)?.profiles.flatMap(function profile({ outcome }) {
                return outcome.status === 'unavailable' ? [] : referenceExternalFile(outcome.path);
            }) ?? [];
        });
}

export function describeEvidenceLocation(file: string, version: RunRecordVersion): RecordEvidenceLocation | null {
    if (version !== currentRunRecordVersion) {
        return null;
    }
    return { kind: isStoreRelativePath(file) ? 'store-relative' : 'external', path: file };
}
