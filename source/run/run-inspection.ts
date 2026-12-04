import path from 'node:path';
import { withFailureFollowUp } from '../engine/failure-follow-up-context.ts';
import type { FileStore } from '../file-store.ts';
import { inspectFailureFollowUp } from './retained-failure-follow-up.ts';
import { readHistoryIndex } from './history-storage.ts';
import { RunResolutionError } from './run-errors.ts';
import type { DetailedInspectionRecord } from './merge-results-schema.ts';
import { inspectRunArtifacts } from './run-inspection-artifacts.ts';
import { createNodeRetainedRecordStore, isRetainedRunId, readRetainedRunRecord } from './run-inspection-record.ts';
import type { RunInspectionTarget, RecordedInspection, WholeRunInspection } from './run-inspection-types.ts';

function describeRecordedRun(
    record: Pick<DetailedInspectionRecord, 'id' | 'kind' | 'startedAt' | 'status'>
): RecordedInspection {
    return { runId: record.id, recordKind: record.kind, status: record.status, startedAt: record.startedAt };
}

async function inspectDetailedRecord(
    record: DetailedInspectionRecord,
    directory: string
): Promise<WholeRunInspection> {
    const identity = describeRecordedRun(record);
    const { facts, identities, result } = record;
    const lineage = record.kind === 'merged' ? record.lineage : null;
    const detail = { ...identity, kind: 'detailed' as const, facts, identities, lineage };
    if (result === null) {
        return { ...detail, result, artifacts: [], failureFollowUp: [] };
    }

    const { artifacts, ...observations } = result;
    const inspectedArtifacts = await inspectRunArtifacts(directory, record, artifacts.map((artifact, ordinal) => ({ artifact, ordinal })));
    return {
        ...detail,
        result: observations,
        artifacts: inspectedArtifacts,
        failureFollowUp: await inspectFailureFollowUp(record.failureFollowUp, result, inspectedArtifacts, 'content')
    };
}

async function inspectRunSummary(
    store: Pick<FileStore, 'read'>,
    directory: string,
    runId: string
): Promise<WholeRunInspection> {
    const index = await readHistoryIndex(store, directory);
    const summary = index?.summaries.find(function matchesId(entry) {
        return entry.id === runId;
    });
    return summary === undefined
        ? { kind: 'unavailable', runId }
        : { kind: 'summary', runId, summary, detailAvailability: 'unavailable' };
}

async function readInspection(runId: string, directory: string): Promise<WholeRunInspection> {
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

export async function inspectWholeRun(input: RunInspectionTarget): Promise<WholeRunInspection> {
    if (!isRetainedRunId(input.runId)) {
        throw new RunResolutionError('Inspection requires an explicit retained run ID.', undefined, 'invalid-request');
    }

    return await readInspection(input.runId, path.resolve(input.runtimeStateDir));
}

type FollowUpRecord = {
    readonly id: string;
    readonly failureFollowUp?: DetailedInspectionRecord['failureFollowUp'];
};
type InspectionCommand = { readonly cwd: string; readonly config: { readonly runtimeStateDir: string; }; };

async function inspectExistingRun(request: RunInspectionTarget): Promise<WholeRunInspection | null> {
    try {
        return await inspectWholeRun(request);
    } catch {
        return null;
    }
}

export async function withInspectedFailureFollowUp(
    record: FollowUpRecord,
    command: InspectionCommand,
    deliver: () => Promise<void>
): Promise<void> {
    await withFailureFollowUp(async function resolve() {
        if ((record.failureFollowUp?.length ?? 0) === 0) {
            return [];
        }
        const inspection = await inspectExistingRun({
            runId: record.id,
            runtimeStateDir: path.resolve(command.cwd, command.config.runtimeStateDir)
        });
        return inspection?.kind === 'detailed' ? inspection.failureFollowUp : [];
    }, deliver);
}
