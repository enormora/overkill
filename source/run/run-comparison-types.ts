import type { WorkId } from '../test-backbone/identity.ts';
import type { RecordedInspection, MissingEvidence } from './run-inspection-types.ts';
import type { RunRecordResult } from './run-record-types.ts';
import type { RunConditionDifference } from './run-comparison-conditions.ts';

export type CompareRunsRequest = {
    readonly runtimeStateDir: string;
    readonly beforeId: string;
    readonly afterId: string;
};

type Side = 'after' | 'before';
type RunComparisonMetadata = Pick<RunRecordResult, 'runnerErrors'> & RecordedInspection;
type Observation = Pick<RunRecordResult['perTest'][number], 'outcome' | 'verdict'>;
export type RunVerdictTransition = {
    readonly workId: WorkId;
    readonly before: Observation;
    readonly after: Observation;
};
export type OneSidedRunObservation = {
    readonly workId: WorkId;
    readonly side: Side;
    readonly observation: Observation;
};
type WorkObservation = { readonly kind: 'observed'; readonly observation: Observation; };
type Unfinished = { readonly kind: 'unfinished'; };
type WorkState = Unfinished | WorkObservation | { readonly kind: 'unobserved'; };
type UnfinishedBefore = { readonly workId: WorkId; readonly before: Unfinished; readonly after: WorkState; };
type UnfinishedAfter = {
    readonly workId: WorkId;
    readonly before: Exclude<WorkState, Unfinished>;
    readonly after: Unfinished;
};

export type UnfinishedRunWork = UnfinishedAfter | UnfinishedBefore;

export type RunComparisonWork = {
    readonly newlyFailing: readonly RunVerdictTransition[];
    readonly recovered: readonly RunVerdictTransition[];
    readonly otherTransitions: readonly RunVerdictTransition[];
    readonly oneSided: readonly OneSidedRunObservation[];
    readonly unfinished: readonly UnfinishedRunWork[];
};

export type UnavailableRunComparisonSide = {
    readonly side: Side;
    readonly runId: string;
    readonly reason: MissingEvidence | 'no-result';
};

type AvailableComparison = RunComparisonWork & {
    readonly kind: 'compared';
    readonly before: RunComparisonMetadata;
    readonly after: RunComparisonMetadata;
    readonly conditions: readonly RunConditionDifference[];
};

type UnavailableComparison = {
    readonly kind: 'unavailable';
    readonly sides: readonly [UnavailableRunComparisonSide, ...readonly UnavailableRunComparisonSide[]];
};

export type RunComparison = AvailableComparison | UnavailableComparison;
