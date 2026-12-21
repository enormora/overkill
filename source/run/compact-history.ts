import { isDeepStrictEqual } from 'node:util';
import { caseIdentityKey } from '../engine/identity.ts';
import type { HistoryPolicy } from '../config/history-policy.ts';
import { emptyDurationState, ingestDurationState, type DurationContribution } from './duration-history-storage.ts';
import type { CheckoutHistory, CompactHistory } from './compact-history-schema.ts';
import {
    historyRunSummary,
    caseOutcomes,
    recordFamilyVerdicts
} from './history-outcomes.ts';
import { partitionRecordOutcomes } from './history-outcome-sources.ts';
import type { HistoryRecord } from './history-record.ts';

const millisecondsPerDay = 86_400_000;

export function emptyCompactHistory(now: string): CompactHistory {
    return { version: 2, updatedAt: now, summaries: [], receipts: [], checkouts: [] };
}

function recent(timestampValue: string, now: string, days: number): boolean {
    return Date.parse(timestampValue) >= Date.parse(now) - days * millisecondsPerDay;
}

function newest<T extends { readonly startedAt: string; readonly id: string; }>(left: T, right: T): number {
    const timeOrder = Date.parse(right.startedAt) - Date.parse(left.startedAt);
    return timeOrder === 0 ? left.id.localeCompare(right.id) : timeOrder;
}

function retainCheckoutHistory(checkout: CheckoutHistory, policy: HistoryPolicy, now: string): CheckoutHistory {
    return {
        ...checkout,
        cases: checkout
            .cases
            .filter(function recentCase(entry) {
                return recent(entry.lastObservedAt, now, policy.staleIdentityRetentionDays);
            })
            .map(function retainObservations(entry) {
                const observations = entry
                    .observations
                    .toSorted(function latest(left, right) {
                        const timeOrder = Date.parse(right.observedAt) - Date.parse(left.observedAt);
                        return timeOrder === 0 ? left.runId.localeCompare(right.runId) : timeOrder;
                    })
                    .slice(0, policy.observationsPerIdentity);
                return { ...entry, observations };
            }),
        durations: ingestDurationState(checkout.durations, [], { familyVerdicts: [], run: null, policy, now })
    };
}

export function retainCompactHistory(index: CompactHistory, policy: HistoryPolicy, now: string): CompactHistory {
    return {
        ...index,
        updatedAt: now,
        summaries: index
            .summaries
            .filter(function withinSummaryWindow(value) {
                return recent(value.startedAt, now, policy.runSummaryRetentionDays);
            })
            .toSorted(newest)
            .slice(0, policy.runSummaryLimit),
        receipts: index.receipts.filter(function withinIdentityWindow(value) {
            return recent(value.startedAt, now, policy.staleIdentityRetentionDays);
        }),
        checkouts: index.checkouts.flatMap(function (checkout) {
            const retained = retainCheckoutHistory(checkout, policy, now);
            return retained.cases.length === 0 && retained.durations.entries.length === 0 ? [] : [ retained ];
        })
    };
}

type IngestionContext = { readonly policy: HistoryPolicy; readonly now: string; readonly testFamily: string | null; };

function shouldIngestRun(index: CompactHistory, record: HistoryRecord, context: IngestionContext): boolean {
    const existingReceipt = index.receipts.find(function sameRun(value) {
        return value.id === record.id;
    });
    return record.status === 'completed' && existingReceipt?.state !== 'completed' &&
        recent(record.startedAt, context.now, context.policy.staleIdentityRetentionDays);
}

export function hasProvisionalRunHistory(index: CompactHistory, record: HistoryRecord, testFamily: string): boolean {
    if (record.detail !== 'compact' || record.status !== 'started' || record.result !== null) {
        return false;
    }
    const hasReceipt = index.receipts.some(function retainedReceipt(receipt) {
        return receipt.id === record.id && receipt.state === 'provisional' && receipt.startedAt === record.startedAt;
    });
    const summary = index.summaries.find(function sameRun(value) {
        return value.id === record.id;
    });
    return hasReceipt && isDeepStrictEqual(summary, historyRunSummary(record, testFamily));
}

function summariesWithRecord(
    index: CompactHistory,
    record: HistoryRecord,
    testFamily: string | null
): CompactHistory['summaries'] {
    if (testFamily === null) {
        return index.summaries;
    }
    return [
        ...index.summaries.filter(function (value) {
            return value.id !== record.id;
        }),
        historyRunSummary(record, testFamily)
    ];
}
type CaseEntry = CheckoutHistory['cases'][number];
type CaseVerdict = CaseEntry['observations'][number]['status'];
type ObservedCase = Pick<CaseEntry, 'identity'> & { readonly status: CaseVerdict; };

function latestCaseObservation(previous: string, current: string): string {
    return Date.parse(previous) > Date.parse(current) ? previous : current;
}

function observeCase(
    previous: CaseEntry | undefined,
    value: ObservedCase,
    record: Pick<HistoryRecord, 'id' | 'startedAt'>
): CaseEntry {
    const current = previous ?? {
        lastObservedAt: record.startedAt,
        observations: [],
        counters: { failed: 0, inconclusive: 0, passed: 0, skipped: 0 }
    };
    const { counters } = current;
    const lastObservedAt = latestCaseObservation(current.lastObservedAt, record.startedAt);
    return {
        identity: value.identity,
        lastObservedAt,
        observations: [ ...current.observations, {
            runId: record.id,
            observedAt: record.startedAt,
            status: value.status
        } ],
        counters: { ...counters, [value.status]: counters[value.status] + 1 }
    };
}

function ingestCheckout(
    history: CheckoutHistory,
    record: HistoryRecord,
    samples: readonly DurationContribution[],
    context: IngestionContext
): CheckoutHistory {
    const cases = new Map(history.cases.map(function caseEntry(value) {
        return [ caseIdentityKey(value.identity), value ];
    }));
    for (const [ key, value ] of caseOutcomes(record)) {
        cases.set(key, observeCase(cases.get(key), value, record));
    }
    const durations = ingestDurationState(history.durations, samples, {
        familyVerdicts: recordFamilyVerdicts(record),
        run: { id: record.id, startedAt: record.startedAt },
        policy: context.policy,
        now: context.now
    });
    return { ...history, cases: Array.from(cases.values()), durations };
}

function ingestCheckouts(
    index: CompactHistory,
    record: HistoryRecord,
    context: IngestionContext
): readonly CheckoutHistory[] {
    const checkouts = new Map(index.checkouts.map(function (history) {
        return [ history.checkout, history ];
    }));
    for (const [ checkout, outcomes ] of partitionRecordOutcomes(record)) {
        const history = checkouts.get(checkout) ?? { checkout, durations: emptyDurationState(context.now), cases: [] };
        checkouts.set(checkout, ingestCheckout(history, outcomes.record, outcomes.durations, context));
    }
    return Array.from(checkouts.values());
}

export function ingestCompactRecord(
    index: CompactHistory,
    record: HistoryRecord,
    context: IngestionContext
): CompactHistory {
    const checkouts = shouldIngestRun(index, record, context)
        ? ingestCheckouts(index, record, context)
        : index.checkouts;
    return retainCompactHistory(
        {
            ...index,
            checkouts,
            summaries: summariesWithRecord(index, record, context.testFamily),
            receipts: [
                ...index.receipts.filter(function otherRun(value) {
                    return value.id !== record.id;
                }),
                {
                    id: record.id,
                    startedAt: record.startedAt,
                    state: record.status === 'started' ? 'provisional' : record.status
                }
            ]
        },
        context.policy,
        context.now
    );
}
