import type { Except } from 'type-fest';
import type { FailureFollowUp } from '../engine/run-result.ts';
import type { WorkId } from '../engine/identity.ts';
import type { RunRecordArtifact } from './run-record-outcomes.ts';
import type { MergedRunRecord, MergeRunFacts, RunRecord, RunRecordResult } from './run-record-types.ts';
import type { HistoryRecord } from './history-record.ts';
import type { HistoryRunSummary } from './compact-history-schema.ts';

export type InspectRunRequest = {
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

export type RunInspection = CompactInspection | DetailedInspection | SummaryInspection | UnavailableInspection;
