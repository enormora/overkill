import path from 'node:path';
import { caseIdentityKey, type CaseId } from '../engine/identity.ts';
import type {
    CaseHistoryInspection,
    CaseHistoryObservation,
    InspectCaseHistoryRequest,
    RecordedCaseHistory
} from './case-history-inspection-types.ts';
import type { CompactHistory } from './compact-history-schema.ts';
import { readRequiredCompactHistory } from './history-storage.ts';
import { RunCollectionError } from './run-errors.ts';
import {
    createNodeRetainedRecordStore,
    readRetainedRunRecord,
    type RetainedRecordStore
} from './run-inspection-record.ts';
import { matchesCaseFileAndTitle, type CaseFileAndTitle } from './run-selection-filters.ts';

type StoredCaseHistory = CompactHistory['cases'][number];
type StoredObservation = StoredCaseHistory['observations'][number];
type DetailAvailability = CaseHistoryObservation['detailAvailability'];
type ReadDetailAvailability = (runId: string) => Promise<DetailAvailability>;

async function readCaseRunRecord(
    store: RetainedRecordStore,
    directory: string,
    runId: string
): ReturnType<typeof readRetainedRunRecord> {
    try {
        return await readRetainedRunRecord(store, directory, runId);
    } catch (error: unknown) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new RunCollectionError(`Cannot inspect run ${runId}: ${reason}`, { cause: error }, 'runtime-state');
    }
}

function createDetailAvailabilityReader(store: RetainedRecordStore, directory: string): ReadDetailAvailability {
    const availabilityByRun = new Map<string, DetailAvailability>();
    return async function readDetailAvailability(runId) {
        const cached = availabilityByRun.get(runId);
        if (cached !== undefined) {
            return cached;
        }
        const evidence = await readCaseRunRecord(store, directory, runId);
        const availability = evidence?.kind === 'detailed'
            ? 'available'
            : evidence?.detailAvailability ?? 'unavailable';
        availabilityByRun.set(runId, availability);
        return availability;
    };
}

function compareObservations(left: StoredObservation, right: StoredObservation): number {
    const timeOrder = Date.parse(right.observedAt) - Date.parse(left.observedAt);
    return timeOrder === 0 ? left.runId.localeCompare(right.runId) : timeOrder;
}

async function inspectCaseEntry(
    entry: StoredCaseHistory,
    readAvailability: ReadDetailAvailability
): Promise<RecordedCaseHistory> {
    const timeline: CaseHistoryObservation[] = [];
    const observations = entry.observations.toSorted(compareObservations);
    for (const observation of observations) {
        timeline.push({ ...observation, detailAvailability: await readAvailability(observation.runId) });
    }
    return { kind: 'recorded', caseId: entry.identity, counters: entry.counters, observations: timeline };
}

async function inspectMatchingCases(
    store: RetainedRecordStore,
    runtimeStateDir: string,
    matchesCase: (caseId: CaseId) => boolean
): Promise<readonly RecordedCaseHistory[]> {
    const directory = path.resolve(runtimeStateDir);
    const index = await readRequiredCompactHistory(store, directory);
    const matches = index
        .cases
        .filter(function matchesIdentity(entry) {
            return matchesCase(entry.identity);
        })
        .toSorted(function compareIdentities(left, right) {
            return caseIdentityKey(left.identity).localeCompare(caseIdentityKey(right.identity));
        });

    const readAvailability = createDetailAvailabilityReader(store, directory);
    const histories: RecordedCaseHistory[] = [];
    for (const entry of matches) {
        histories.push(await inspectCaseEntry(entry, readAvailability));
    }
    return histories;
}

export async function readCaseHistory(
    store: RetainedRecordStore,
    request: InspectCaseHistoryRequest
): Promise<CaseHistoryInspection> {
    const key = caseIdentityKey(request.caseId);
    const [ history ] = await inspectMatchingCases(store, request.runtimeStateDir, function matchesExactCase(caseId) {
        return caseIdentityKey(caseId) === key;
    });
    return history ?? { kind: 'unavailable', caseId: request.caseId };
}

export async function readCasesByFileAndTitle(
    store: RetainedRecordStore,
    runtimeStateDir: string,
    selectors: CaseFileAndTitle
): Promise<readonly RecordedCaseHistory[]> {
    return await inspectMatchingCases(store, runtimeStateDir, function matchesSelectors(caseId) {
        return matchesCaseFileAndTitle(caseId, selectors);
    });
}

export async function inspectCaseHistory(request: InspectCaseHistoryRequest): Promise<CaseHistoryInspection> {
    return await readCaseHistory(createNodeRetainedRecordStore(), request);
}

export async function inspectCasesByFileAndTitle(
    runtimeStateDir: string,
    selectors: CaseFileAndTitle
): Promise<readonly RecordedCaseHistory[]> {
    return await readCasesByFileAndTitle(createNodeRetainedRecordStore(), runtimeStateDir, selectors);
}
