import type { Except } from 'type-fest';
import type { FailureFollowUp } from '../engine/run-result.ts';
import type { WorkId } from '../engine/identity.ts';
import type { FailedCheck, SourceLocation } from '../assertion-protocol/assertion-node-shape.ts';
import type { RunRecordArtifact, RunRecordTestFailure } from './run-record-outcomes.ts';
import type { MergedRunRecord, MergeRunFacts, RunRecord, RunRecordResult } from './run-record-types.ts';
import type { HistoryRecord } from './history-record.ts';
import type { HistoryRunSummary } from './compact-history-schema.ts';

export type RunInspectionTarget = {
    readonly runtimeStateDir: string;
    readonly runId: string;
};

export type MissingEvidence = 'not-recorded' | 'pruned' | 'unavailable';
type ArtifactAvailability = MissingEvidence | 'available';

export type RunInspectionArtifact = {
    readonly artifact: RunRecordArtifact;
    readonly availability: ArtifactAvailability;
    readonly files: readonly { readonly path: string; readonly availability: ArtifactAvailability; }[];
};

export type RecordedInspection = {
    readonly runId: string;
    readonly recordKind: 'merged' | 'single';
    readonly status: RunRecord['status'];
    readonly startedAt: string;
};

type SummaryInspection = {
    readonly kind: 'summary';
    readonly runId: string;
    readonly summary: HistoryRunSummary;
    readonly detailAvailability: MissingEvidence;
};

type UnavailableInspection = { readonly kind: 'unavailable'; readonly runId: string; };

type CompactInspection = RecordedInspection & {
    readonly kind: 'compact';
    readonly facts: HistoryRecord['facts'];
    readonly result: HistoryRecord['result'];
    readonly detailAvailability: MissingEvidence;
};

type DetailedInspection = RecordedInspection & {
    readonly kind: 'detailed';
    readonly failureFollowUp: readonly FailureFollowUp[];
    readonly facts: MergeRunFacts | null;
    readonly identities: readonly WorkId[];
    readonly lineage: MergedRunRecord['lineage'] | null;
    readonly result: Except<RunRecordResult, 'artifacts'> | null;
    readonly artifacts: readonly RunInspectionArtifact[];
};

export type WholeRunInspection = CompactInspection | DetailedInspection | SummaryInspection | UnavailableInspection;

export const runInspectionSections = [ 'summary', 'facts', 'diagnostics', 'diffs', 'output', 'artifacts' ] as const;
export type RunInspectionSection = typeof runInspectionSections[number];

export type RunInspectionQuery = {
    readonly work: readonly WorkId[];
    readonly attempts: readonly number[];
    readonly failures: readonly string[];
    readonly sections: readonly RunInspectionSection[];
    readonly limit: number;
    readonly maxBytes: number;
    readonly cursor: string | null;
};

export type InspectRunRequest = RunInspectionTarget | (RunInspectionTarget & { readonly query: RunInspectionQuery; });
export type RunInspectionEvidenceState = 'available' | 'empty' | 'query-excluded' | MissingEvidence;
export type RunInspectionOwner =
    | { readonly kind: 'work'; readonly work: WorkId; readonly attempt: number | null; }
    | { readonly kind: 'case'; readonly case: WorkId['case']; readonly attempt: number | null; }
    | { readonly kind: 'run'; };

type CheckEvidence = Pick<FailedCheck, 'actual' | 'expected' | 'diff' | 'path' | 'summary'>;
type FailureEvidence = Exclude<RunRecordTestFailure, { readonly kind: 'assertion' | 'resource-check'; }>;

export type RunInspectionEntry =
    | { readonly kind: 'summary'; readonly value: RunRecordResult['summary'] | HistoryRunSummary | null; }
    | { readonly kind: 'facts'; readonly name: string; readonly value: unknown; }
    | { readonly kind: 'work'; readonly owner: RunInspectionOwner; readonly verdict: string | null; }
    | { readonly kind: 'attempt'; readonly owner: RunInspectionOwner; readonly verdict: string; }
    | {
        readonly kind: 'failure';
        readonly key: string;
        readonly owner: RunInspectionOwner;
        readonly failureKind: RunRecordTestFailure['kind'];
        readonly summary: string;
        readonly location: SourceLocation | null;
        readonly evidence: FailureEvidence | null;
    }
    | { readonly kind: 'runner-error'; readonly owner: RunInspectionOwner; readonly error: NonNullable<HistoryRecord['result']>['runnerErrors'][number]; }
    | { readonly kind: 'resource-finding'; readonly resource: string; readonly finding: { readonly target: string | null; readonly summary: string; }; }
    | {
        readonly kind: 'diff';
        readonly key: string;
        readonly owner: RunInspectionOwner;
        readonly check: CheckEvidence;
    }
    | { readonly kind: 'output'; readonly owner: RunInspectionOwner; readonly value: Extract<RunRecordArtifact['payload'], { readonly kind: 'captured-output'; }>; }
    | {
        readonly kind: 'artifact';
        readonly owner: RunInspectionOwner;
        readonly id: RunRecordArtifact['id'];
        readonly availability: ArtifactAvailability;
        readonly files: RunInspectionArtifact['files'];
        readonly omission: string | null;
    }
    | { readonly kind: 'follow-up'; readonly value: FailureFollowUp; }
    | { readonly kind: 'response-truncated'; readonly section: RunInspectionSection; readonly key: string | null; };

export type RunInspection = {
    readonly kind: 'detailed' | 'compact' | 'summary';
    readonly runId: string;
    readonly recordKind: 'single' | 'merged' | null;
    readonly detailAvailability: ArtifactAvailability;
    readonly status: RunRecord['status'] | HistoryRunSummary['status'];
    readonly startedAt: string;
    readonly sections: Readonly<Record<RunInspectionSection, RunInspectionEvidenceState>>;
    readonly entries: readonly RunInspectionEntry[];
    readonly selectionApplied: boolean;
    readonly diagnosticPreview: boolean;
    readonly omittedMatches: number;
    readonly nextCursor: string | null;
} | {
    readonly kind: 'unavailable';
    readonly runId: string;
    readonly reason: 'pruned' | 'unavailable';
};
