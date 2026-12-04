import type { HistoryRunSummary } from './compact-history-schema.ts';
import { readHistoryIndex } from './history-storage.ts';
import { inspectionDigest, rejectInspectionRequest } from './run-inspection-cursor.ts';
import {
    createNodeRetainedRecordStore,
    isRetainedRunId,
    readRetainedRunRecord,
    type RetainedRecordStore
} from './run-inspection-record.ts';

type SummarySnapshot = { readonly kind: 'summary'; readonly summary: HistoryRunSummary; readonly fingerprint: string; };
export type InspectionSnapshot = NonNullable<Awaited<ReturnType<typeof readRetainedRunRecord>>> | SummarySnapshot;

export async function readInspectionSnapshot(
    directory: string,
    runId: string,
    store: RetainedRecordStore
): Promise<InspectionSnapshot | null> {
    if (!isRetainedRunId(runId)) {
        return rejectInspectionRequest('Inspection requires an explicit retained run ID.');
    }
    const evidence = await readRetainedRunRecord(store, directory, runId);
    if (evidence !== null) {
        return evidence;
    }
    const index = await readHistoryIndex(store, directory);
    const summary = index?.summaries.find(function matchesRun(entry) {
        return entry.id === runId;
    });
    return summary === undefined ? null : {
        kind: 'summary',
        summary,
        fingerprint: inspectionDigest(JSON.stringify(summary))
    };
}

export async function readNodeInspectionSnapshot(directory: string, runId: string): Promise<InspectionSnapshot | null> {
    return await readInspectionSnapshot(directory, runId, createNodeRetainedRecordStore());
}
