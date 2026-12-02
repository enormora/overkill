import type { CaseId } from '../engine/identity.ts';
import type { CompactHistory } from './compact-history-schema.ts';
import type { MissingEvidence } from './run-inspection-types.ts';

type StoredCaseHistory = CompactHistory['cases'][number];

export type InspectCaseHistoryRequest = {
    readonly runtimeStateDir: string;
    readonly caseId: CaseId;
};

export type CaseHistoryObservation = StoredCaseHistory['observations'][number] & {
    readonly detailAvailability: MissingEvidence | 'available';
};

export type RecordedCaseHistory = {
    readonly kind: 'recorded';
    readonly caseId: CaseId;
    readonly counters: StoredCaseHistory['counters'];
    readonly observations: readonly CaseHistoryObservation[];
};

export type CaseHistoryInspection = RecordedCaseHistory | {
    readonly kind: 'unavailable';
    readonly caseId: CaseId;
};
