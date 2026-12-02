import path from 'node:path';
import type { FileStore } from '../file-store.ts';
import { readCompactHistory } from './history-storage.ts';
import { RunCollectionError, RunResolutionError } from './run-errors.ts';
import type { DetailedInspectionRecord } from './merge-results-schema.ts';
import { inspectRunArtifacts } from './run-inspection-artifacts.ts';
import { createNodeRetainedRecordStore, isRetainedRunId, readRetainedRunRecord } from './run-inspection-record.ts';
import type { InspectRunRequest, RecordedInspection, RunInspection } from './run-inspection-types.ts';

function describeRecordedRun(
    record: Pick<DetailedInspectionRecord, 'id' | 'kind' | 'startedAt' | 'status'>
): RecordedInspection {
    return { runId: record.id, recordKind: record.kind, status: record.status, startedAt: record.startedAt };
}

async function inspectDetailedRecord(
    record: DetailedInspectionRecord,
    directory: string
): Promise<RunInspection> {
    const identity = describeRecordedRun(record);
    const { facts, identities, result } = record;
    const lineage = record.kind === 'merged' ? record.lineage : null;
    const detail = { ...identity, kind: 'detailed' as const, facts, identities, lineage };
    if (result === null) {
        return { ...detail, result, artifacts: [] };
    }

    const { artifacts, ...observations } = result;
    return {
        ...detail,
        result: observations,
        artifacts: await inspectRunArtifacts(directory, record, artifacts)
    };
}

async function inspectRunSummary(
    store: Pick<FileStore, 'read'>,
    directory: string,
    runId: string
): Promise<RunInspection> {
    const index = await readCompactHistory(store, directory);
    const summary = index?.summaries.find(function matchesId(entry) {
        return entry.id === runId;
    });
    return summary === undefined
        ? { kind: 'unavailable', runId }
        : { kind: 'summary', runId, summary, detailAvailability: 'unavailable' };
}

async function readInspection(runId: string, directory: string): Promise<RunInspection> {
    const store = createNodeRetainedRecordStore();
    const evidence = await readRetainedRunRecord(store, directory, runId);
    if (evidence === null) {
        return await inspectRunSummary(store, directory, runId);
    }
    if (evidence.kind === 'detailed') {
        return await inspectDetailedRecord(evidence.record, directory);
    }
    const { record, detailAvailability } = evidence;
    return {
        kind: 'compact',
        ...describeRecordedRun(record),
        facts: record.facts,
        result: record.result,
        detailAvailability
    };
}

export async function inspectRun(input: InspectRunRequest): Promise<RunInspection> {
    if (!isRetainedRunId(input.runId)) {
        throw new RunResolutionError('Inspection requires an explicit retained run ID.', undefined, 'invalid-request');
    }

    try {
        return await readInspection(input.runId, path.resolve(input.runtimeStateDir));
    } catch (error: unknown) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new RunCollectionError(`Cannot inspect run ${input.runId}: ${reason}`, { cause: error }, 'runtime-state');
    }
}
