import type { BenchmarkProfileKind, BenchmarkProfileOutcome } from '../engine/benchmark-profiling.ts';
import type { WorkId } from '../test-backbone/identity.ts';
import type { FailedCheck, SourceLocation } from '../assertion-protocol/assertion-node-shape.ts';
import type { FailureFollowUp } from '../engine/run-result.ts';
import type { CompletionReceipt } from '../engine/completion-receipt.ts';
import type { RunRecordArtifact, RunRecordTestFailure } from './run-record-outcomes.ts';
import type { RunRecord, RunRecordResult } from './run-record-types.ts';
import type { RecordEvidenceLocation } from './record-evidence-location.ts';
import type { HistoryRecord } from './history-record.ts';
import type { HistoryRunSummary } from './compact-history-schema.ts';

type RunInspectionTarget = {
    readonly runtimeStateDir: string;
    readonly runId: string;
};

export type MissingEvidence = 'not-recorded' | 'pruned' | 'unavailable';
type ArtifactAvailability = MissingEvidence | 'available';

export type RunInspectionArtifact = {
    readonly artifact: RunRecordArtifact;
    readonly availability: ArtifactAvailability;
    readonly files: readonly {
        readonly path: string;
        readonly availability: ArtifactAvailability;
        readonly location: RecordEvidenceLocation | null;
    }[];
};

export type RecordedInspection = {
    readonly runId: string;
    readonly recordKind: 'merged' | 'single';
    readonly status: RunRecord['status'];
    readonly startedAt: string;
};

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

type RunInspectionNavigation = { readonly projectRoot: string; } | { readonly projectRoot?: never; };
export type InspectRunRequest =
    RunInspectionNavigation &
    (
        RunInspectionTarget | RunInspectionTarget & { readonly query: RunInspectionQuery; }
    );
export type HistoryInspectionQuery = RunInspectionNavigation & {
    readonly work: readonly string[];
    readonly attempts: readonly number[];
    readonly failures: readonly string[];
    readonly sections: readonly RunInspectionSection[];
    readonly limit: number;
    readonly maxBytes: number;
    readonly cursor: string | null;
};
export type RunInspectionEvidenceState = MissingEvidence | 'available' | 'empty' | 'query-excluded';
type CaseOwner = { readonly kind: 'case'; readonly case: WorkId['case']; readonly attempt: number | null; };
type RunOwner = { readonly kind: 'run'; };
type WorkOwner = { readonly kind: 'work'; readonly work: WorkId; readonly attempt: number | null; };
export type RunInspectionOwner = CaseOwner | RunOwner | WorkOwner;

type CheckEvidence = Pick<FailedCheck, 'actual' | 'diff' | 'expected' | 'path' | 'summary'>;
type FailureEvidence = Exclude<RunRecordTestFailure, { readonly kind: 'assertion' | 'resource-check'; }>;

type ArtifactEntry = {
    readonly kind: 'artifact';
    readonly owner: RunInspectionOwner;
    readonly id: RunRecordArtifact['id'];
    readonly availability: ArtifactAvailability;
    readonly files: RunInspectionArtifact['files'];
    readonly omission: string | null;
};
type BenchmarkProfileOmissionEntry = {
    readonly kind: 'benchmark-profile-omission';
    readonly work: WorkId;
    readonly profile: BenchmarkProfileKind;
    readonly status: Exclude<BenchmarkProfileOutcome['status'], 'captured'>;
    readonly cause: 'other' | 'storage-limit';
    readonly reason: string;
};
type AttemptEntry = { readonly kind: 'attempt'; readonly owner: RunInspectionOwner; readonly verdict: string; };
type DifferenceEntry = {
    readonly kind: 'diff';
    readonly key: string;
    readonly owner: RunInspectionOwner;
    readonly check: CheckEvidence;
};
type FactEntry = { readonly kind: 'facts'; readonly name: string; readonly value: unknown; };
type FailureEntry = {
    readonly kind: 'failure';
    readonly key: string;
    readonly owner: RunInspectionOwner;
    readonly failureKind: RunRecordTestFailure['kind'];
    readonly summary: string;
    readonly location: SourceLocation | null;
    readonly evidence: FailureEvidence | null;
};
type FollowUpEntry = { readonly kind: 'follow-up'; readonly value: FailureFollowUp; };
type OutputEntry = {
    readonly kind: 'output';
    readonly owner: RunInspectionOwner;
    readonly value: Extract<RunRecordArtifact['payload'], { readonly kind: 'captured-output'; }>;
};
type ResourceEntry = {
    readonly kind: 'resource-finding';
    readonly resource: string;
    readonly finding: { readonly target: string | null; readonly summary: string; };
};
type OmissionEntry = {
    readonly kind: 'response-truncated';
    readonly section: RunInspectionSection;
    readonly key: string | null;
};
type ErrorEntry = {
    readonly kind: 'runner-error';
    readonly owner: RunInspectionOwner;
    readonly error: NonNullable<HistoryRecord['result']>['runnerErrors'][number];
};
type SummaryEntry = {
    readonly kind: 'summary';
    readonly receipt: CompletionReceipt;
    readonly value: HistoryRunSummary | RunRecordResult['summary'] | null;
};
type WorkEntry = { readonly kind: 'work'; readonly owner: RunInspectionOwner; readonly verdict: string | null; };

type DiagnosticEntry = AttemptEntry | ErrorEntry | FailureEntry | ResourceEntry | WorkEntry;
type ReferenceEntry = ArtifactEntry | BenchmarkProfileOmissionEntry | FollowUpEntry | OutputEntry;
type RunFactEntry = FactEntry | SummaryEntry;
export type RunInspectionEntry = DiagnosticEntry | DifferenceEntry | OmissionEntry | ReferenceEntry | RunFactEntry;

export type RunInspection = {
    readonly kind: 'compact' | 'detailed' | 'summary';
    readonly runId: string;
    readonly recordKind: 'merged' | 'single' | null;
    readonly detailAvailability: ArtifactAvailability;
    readonly status: HistoryRunSummary['status'] | RunRecord['status'];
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
