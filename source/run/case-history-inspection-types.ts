import type { CaseId } from '../test-backbone/identity.ts';
import type { CheckoutHistory } from './compact-history-schema.ts';
import type { MissingEvidence } from './run-inspection-types.ts';

type StoredCaseHistory = CheckoutHistory['cases'][number];

export type InspectCaseHistoryRequest =
    {
        readonly runtimeStateDir: string;
        readonly caseId: CaseId;
    } &
    (
        { readonly scope: 'project'; readonly projectRoot?: never; } |
        { readonly scope?: 'checkout' | undefined; readonly projectRoot?: string | undefined; }
    );

export type CaseHistoryObservation = StoredCaseHistory['observations'][number] & {
    readonly checkout: string | null;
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
