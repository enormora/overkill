import path from 'node:path';
import type { FileStore } from '../file-store.ts';
import { runtimeStatePath } from '../config/types.ts';
import type { HistoryRunSummary as StoredSummary } from './compact-history-schema.ts';
import { compareHistoryRuns } from './history-state-access.ts';
import { HistoryReadError } from './history-state-error.ts';
import { readRequiredHistoryIndex } from './history-storage.ts';
import type { HistoryOptions, HistoryRunSummary, ResolvedHistoryScope } from './history-types.ts';
import {
    createNodeRetainedRecordStore,
    readHistoryRecord,
    type HistoryRecordEvidence
} from './run-inspection-record.ts';

type ReadHistoryRecord = (directory: string, runId: string) => Promise<HistoryRecordEvidence | null>;

function hasReplayEvidence(summary: StoredSummary, record: HistoryRecordEvidence['record']): boolean {
    return summary.replayable && record.kind === 'single' && record.facts !== null &&
        record.replayPlan !== null && record.replayProfile !== null;
}

function replayAvailability(
    evidence: HistoryRecordEvidence | null,
    summary: StoredSummary
): HistoryRunSummary['replay'] {
    if (evidence === null) {
        return 'unavailable';
    }
    if (evidence.record.detail === 'compact') {
        return evidence.detailAvailability === 'pruned' ? 'pruned' : 'unavailable';
    }
    if (!hasReplayEvidence(summary, evidence.record)) {
        return 'unavailable';
    }
    return summary.status === 'interrupted' ? 'available-interrupted' : 'available';
}

async function summarizeRun(
    summary: StoredSummary,
    directory: string,
    readRecord: ReadHistoryRecord
): Promise<HistoryRunSummary> {
    const { replayable: _replayable, ...fields } = summary;
    const evidence = await readRecord(directory, summary.id);
    return { ...fields, replay: replayAvailability(evidence, summary) };
}

async function readSummaries(
    store: Pick<FileStore, 'read'>,
    directory: string,
    scope: ResolvedHistoryScope
): Promise<readonly StoredSummary[]> {
    const index = await readRequiredHistoryIndex(store, directory);
    return index
        .summaries
        .filter(function (summary) {
            return scope.kind === 'project' || scope.checkout !== null && summary.origins.some(function (origin) {
                return origin.checkout === scope.checkout;
            });
        })
        .toSorted(compareHistoryRuns);
}

export async function readHistorySummaries(
    store: Pick<FileStore, 'read'>,
    directory: string,
    readRecord: ReadHistoryRecord,
    scope: ResolvedHistoryScope
): Promise<readonly HistoryRunSummary[]> {
    const summaries = await readSummaries(store, directory, scope);
    return await Promise.all(summaries.map(async function (summary) {
        return await summarizeRun(summary, directory, readRecord);
    }));
}

async function readNodeHistoryRecord(directory: string, runId: string): Promise<HistoryRecordEvidence | null> {
    return await readHistoryRecord(createNodeRetainedRecordStore(), directory, runId);
}

export async function readNodeHistorySummaries(
    store: Pick<FileStore, 'read'>,
    directory: string,
    scope: ResolvedHistoryScope
): Promise<readonly HistoryRunSummary[]> {
    return await readHistorySummaries(store, directory, readNodeHistoryRecord, scope);
}

async function readReplayCandidate(summary: StoredSummary, directory: string): Promise<HistoryRunSummary | null> {
    try {
        return await summarizeRun(summary, directory, readNodeHistoryRecord);
    } catch (error: unknown) {
        if (error instanceof HistoryReadError) {
            return null;
        }
        throw error;
    }
}

export async function listReplayCandidates(options: HistoryOptions): Promise<readonly HistoryRunSummary[]> {
    const directory = path.resolve(options.projectRoot, runtimeStatePath(options.config.runtimeStateDir));
    const summaries = await readSummaries(createNodeRetainedRecordStore(), directory, { kind: 'project' });
    const candidates = await Promise.all(
        summaries
            .filter(function (summary) {
                return summary.replayable;
            })
            .map(async function (summary) {
                return await readReplayCandidate(summary, directory);
            })
    );
    return candidates.filter(function (run): run is HistoryRunSummary {
        return run?.replay === 'available' || run?.replay === 'available-interrupted';
    });
}
