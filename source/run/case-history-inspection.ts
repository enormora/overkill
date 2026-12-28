import path from 'node:path';
import { caseIdentityKey, type CaseId } from '../test-backbone/identity.ts';
import type {
    CaseHistoryInspection,
    CaseHistoryObservation,
    InspectCaseHistoryRequest,
    RecordedCaseHistory
} from './case-history-inspection-types.ts';
import type { CheckoutHistory } from './compact-history-schema.ts';
import { readStoredCheckout } from './run-origin.ts';
import { parseHistoryScope, type ResolvedHistoryScope } from './history-types.ts';
import { historyStateError } from './history-state-error.ts';
import { readRequiredHistoryIndex } from './history-storage.ts';
import {
    createNodeRetainedRecordStore,
    readRetainedRunRecord,
    type RetainedRecordStore
} from './run-inspection-record.ts';
import { matchesCaseFileAndTitle, type CaseFileAndTitle } from './run-selection-filters.ts';

type StoredCaseHistory = CheckoutHistory['cases'][number];
type StoredObservation = StoredCaseHistory['observations'][number] & { readonly checkout: string | null; };

type DetailAvailability = CaseHistoryObservation['detailAvailability'];
type ReadDetailAvailability = (runId: string) => Promise<DetailAvailability>;

function createDetailAvailabilityReader(store: RetainedRecordStore, directory: string): ReadDetailAvailability {
    const availabilityByRun = new Map<string, DetailAvailability>();
    return async function readDetailAvailability(runId) {
        const cached = availabilityByRun.get(runId);
        if (cached !== undefined) {
            return cached;
        }
        const evidence = await readRetainedRunRecord(store, directory, runId);
        const availability = evidence?.kind === 'detailed'
            ? 'available'
            : evidence?.detailAvailability ?? 'unavailable';
        availabilityByRun.set(runId, availability);
        return availability;
    };
}

function compareObservations(left: StoredObservation, right: StoredObservation): number {
    const timeOrder = Date.parse(right.observedAt) - Date.parse(left.observedAt);
    if (timeOrder !== 0) {
        return timeOrder;
    }
    const runOrder = left.runId.localeCompare(right.runId);
    return runOrder === 0 ? (left.checkout ?? '').localeCompare(right.checkout ?? '') : runOrder;
}

type CaseTimeline = {
    readonly caseId: CaseId;
    readonly counters: StoredCaseHistory['counters'];
    readonly observations: readonly StoredObservation[];
};
async function inspectCaseEntry(
    entry: CaseTimeline,
    readAvailability: ReadDetailAvailability
): Promise<RecordedCaseHistory> {
    const timeline: CaseHistoryObservation[] = [];
    for (const observation of entry.observations.toSorted(compareObservations)) {
        timeline.push({ ...observation, detailAvailability: await readAvailability(observation.runId) });
    }
    return { kind: 'recorded', caseId: entry.caseId, counters: entry.counters, observations: timeline };
}

function collectTimeline(
    previous: CaseTimeline | undefined,
    entry: StoredCaseHistory,
    checkout: string | null
): CaseTimeline {
    const { counters } = entry;
    return {
        caseId: entry.identity,
        counters: previous === undefined ? counters : {
            passed: previous.counters.passed + counters.passed,
            failed: previous.counters.failed + counters.failed,
            skipped: previous.counters.skipped + counters.skipped,
            inconclusive: previous.counters.inconclusive + counters.inconclusive
        },
        observations: [
            ...previous?.observations ?? [],
            ...entry.observations.map(function (observation) {
                return { ...observation, checkout };
            })
        ]
    };
}

function scopeCheckouts(
    checkouts: readonly CheckoutHistory[],
    scope: ResolvedHistoryScope
): readonly CheckoutHistory[] {
    return scope.kind === 'project' ? checkouts : checkouts.filter(function (history) {
        return scope.checkout !== null && history.checkout === scope.checkout;
    });
}

function collectCaseTimelines(
    partitions: readonly CheckoutHistory[],
    matchesCase: (caseId: CaseId) => boolean
): readonly CaseTimeline[] {
    const timelines = new Map<string, CaseTimeline>();
    for (const { cases, checkout } of partitions) {
        const matching = cases.filter(function (entry) {
            return matchesCase(entry.identity);
        });
        for (const entry of matching) {
            const key = caseIdentityKey(entry.identity);
            timelines.set(key, collectTimeline(timelines.get(key), entry, checkout));
        }
    }
    return Array.from(timelines.values()).toSorted(function (left, right) {
        return caseIdentityKey(left.caseId).localeCompare(caseIdentityKey(right.caseId));
    });
}

async function inspectMatchingCases(
    store: RetainedRecordStore,
    runtimeStateDir: string,
    scope: ResolvedHistoryScope,
    matchesCase: (caseId: CaseId) => boolean
): Promise<readonly RecordedCaseHistory[]> {
    const directory = path.resolve(runtimeStateDir);
    const index = await readRequiredHistoryIndex(store, directory);
    const ordered = collectCaseTimelines(scopeCheckouts(index.checkouts, scope), matchesCase);
    const readAvailability = createDetailAvailabilityReader(store, directory);
    const inspected: RecordedCaseHistory[] = [];
    for (const timeline of ordered) {
        inspected.push(await inspectCaseEntry(timeline, readAvailability));
    }
    return inspected;
}

export async function readCaseHistory(
    store: RetainedRecordStore,
    request: InspectCaseHistoryRequest,
    scope: ResolvedHistoryScope
): Promise<CaseHistoryInspection> {
    const key = caseIdentityKey(request.caseId);
    const [ history ] = await inspectMatchingCases(
        store,
        request.runtimeStateDir,
        scope,
        function matchesExactCase(caseId) {
            return caseIdentityKey(caseId) === key;
        }
    );
    return history ?? { kind: 'unavailable', caseId: request.caseId };
}

export async function readCasesByFileAndTitle(
    store: RetainedRecordStore,
    runtimeStateDir: string,
    selectors: CaseFileAndTitle,
    scope: ResolvedHistoryScope
): Promise<readonly RecordedCaseHistory[]> {
    return await inspectMatchingCases(store, runtimeStateDir, scope, function matchesSelectors(caseId) {
        return matchesCaseFileAndTitle(caseId, selectors);
    });
}

async function inspectCheckout(directory: string, root: string): Promise<string | null> {
    try {
        return await readStoredCheckout(directory, root);
    } catch (error: unknown) {
        throw historyStateError(error);
    }
}

export async function inspectCaseHistory(request: InspectCaseHistoryRequest): Promise<CaseHistoryInspection> {
    const scope = parseHistoryScope(request.scope);
    if (scope === 'project') {
        return await readCaseHistory(createNodeRetainedRecordStore(), request, { kind: 'project' });
    }
    const checkout = await inspectCheckout(path.resolve(request.runtimeStateDir), request.projectRoot ?? process.cwd());
    return await readCaseHistory(createNodeRetainedRecordStore(), request, { kind: 'checkout', checkout });
}

export async function inspectCasesByFileAndTitle(
    runtimeStateDir: string,
    selectors: CaseFileAndTitle,
    scope: ResolvedHistoryScope
): Promise<readonly RecordedCaseHistory[]> {
    return await readCasesByFileAndTitle(createNodeRetainedRecordStore(), runtimeStateDir, selectors, scope);
}
