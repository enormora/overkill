import path from 'node:path';
import type { DetailedInspectionRecord } from './merge-results-schema.ts';
import { compareRecordedConditions } from './run-comparison-conditions.ts';
import type { CompareRunsRequest, RunComparison, UnavailableRunComparisonSide } from './run-comparison-types.ts';
import { compareRecordedWork, indexComparableWork } from './run-comparison-work.ts';
import { RunCollectionError, RunResolutionError } from './run-errors.ts';
import {
    createNodeRetainedRecordStore,
    isRetainedRunId,
    readRetainedRunRecord,
    type RetainedRecordStore
} from './run-inspection-record.ts';
import type { RunRecordResult } from './run-record-types.ts';

type AvailableRecord = DetailedInspectionRecord & { readonly result: RunRecordResult; };
type AvailableEvidence = { readonly kind: 'available'; readonly record: AvailableRecord; };
type UnavailableEvidence = { readonly kind: 'unavailable'; readonly reason: UnavailableRunComparisonSide['reason']; };
type ReadResult = AvailableEvidence | UnavailableEvidence;

async function readEvidence(store: RetainedRecordStore, directory: string, runId: string): Promise<
    Awaited<ReturnType<typeof readRetainedRunRecord>>
> {
    try {
        return await readRetainedRunRecord(store, directory, runId);
    } catch (error: unknown) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new RunCollectionError(`Cannot compare run ${runId}: ${reason}`, { cause: error }, 'runtime-state');
    }
}

async function readComparisonRun(store: RetainedRecordStore, directory: string, runId: string): Promise<ReadResult> {
    const evidence = await readEvidence(store, directory, runId);
    if (evidence === null) {
        return { kind: 'unavailable', reason: 'unavailable' };
    }
    if (evidence.kind === 'compact') {
        return { kind: 'unavailable', reason: evidence.detailAvailability };
    }
    const { record } = evidence;
    return record.result === null
        ? { kind: 'unavailable', reason: 'no-result' }
        : { kind: 'available', record: { ...record, result: record.result } };
}

type Compared = Extract<RunComparison, { readonly kind: 'compared'; }>;

function describeRun(record: AvailableRecord): Compared['before'] {
    return {
        runId: record.id,
        recordKind: record.kind,
        status: record.status,
        startedAt: record.startedAt,
        runnerErrors: record.result.runnerErrors
    };
}

function compareRecords(left: AvailableRecord, right: AvailableRecord): Compared {
    const beforeWork = indexComparableWork(left.id, left.identities, left.result);
    const afterWork = right === left ? beforeWork : indexComparableWork(right.id, right.identities, right.result);
    return {
        kind: 'compared',
        before: describeRun(left),
        after: describeRun(right),
        conditions: compareRecordedConditions(left, right),
        ...compareRecordedWork(beforeWork, afterWork)
    };
}

function compareEvidence(
    beforeId: string,
    afterId: string,
    before: ReadResult,
    after: ReadResult
): RunComparison {
    if (before.kind === 'unavailable') {
        return {
            kind: 'unavailable',
            sides: [
                { side: 'before', runId: beforeId, reason: before.reason },
                ...after.kind === 'unavailable'
                    ? [ { side: 'after' as const, runId: afterId, reason: after.reason } ]
                    : []
            ]
        };
    }
    if (after.kind === 'unavailable') {
        return { kind: 'unavailable', sides: [ { side: 'after', runId: afterId, reason: after.reason } ] };
    }

    return compareRecords(before.record, after.record);
}

export async function compareRetainedRuns(
    store: RetainedRecordStore,
    request: CompareRunsRequest
): Promise<RunComparison> {
    const { beforeId, afterId } = request;
    if (!isRetainedRunId(beforeId) || !isRetainedRunId(afterId)) {
        throw new RunResolutionError(
            'Comparison requires explicit before and after run IDs.',
            undefined,
            'invalid-request'
        );
    }

    const directory = path.resolve(request.runtimeStateDir);
    const before = await readComparisonRun(store, directory, beforeId);
    const after = afterId === beforeId ? before : await readComparisonRun(store, directory, afterId);
    return compareEvidence(beforeId, afterId, before, after);
}

export async function compareRuns(request: CompareRunsRequest): Promise<RunComparison> {
    return await compareRetainedRuns(createNodeRetainedRecordStore(), request);
}
