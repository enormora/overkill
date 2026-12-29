import { caseIdentityKey, workIdentityKey } from '../test-backbone/identity.ts';
import { emptyDurationState } from './duration-history-storage.ts';
import type { CheckoutHistory, CompactHistory, LegacyCompactHistory } from './compact-history-schema.ts';

type FindCheckout = (runId: string) => string | null;
type CaseEntry = CheckoutHistory['cases'][number];
type WorkEntry = CheckoutHistory['durations']['entries'][number];
type CaseObservation = CaseEntry['observations'][number];
type WorkObservation = WorkEntry['observations'][number];

function latest(left: string, right: string): string {
    return Date.parse(left) >= Date.parse(right) ? left : right;
}

function checkoutOf(observations: ReadonlyMap<string, string>, runId: string | null): string | null {
    return runId === null ? null : observations.get(runId) ?? null;
}

function partition<T>(values: readonly T[], checkout: (value: T) => string | null): Map<string | null, T[]> {
    const groups = new Map<string | null, T[]>();
    for (const value of values) {
        const key = checkout(value);
        const group = groups.get(key) ?? [];
        group.push(value);
        groups.set(key, group);
    }
    return groups;
}

function countCases(
    observations: readonly CaseObservation[],
    initial: CaseEntry['counters'],
    factor: -1 | 1
): CaseEntry['counters'] {
    const counters = { ...initial };
    for (const observation of observations) {
        counters[observation.status] += factor;
        if (counters[observation.status] < 0) {
            throw new Error('Legacy case counters are inconsistent with retained observations.');
        }
    }
    return counters;
}

const earliestTimestamp = '0000-01-01T00:00:00.000Z';
const noCases = { failed: 0, inconclusive: 0, passed: 0, skipped: 0 };

function partitionCase(entry: CaseEntry, find: FindCheckout): readonly (readonly [string | null, CaseEntry])[] {
    const groups = partition(entry.observations, function (observation) {
        return find(observation.runId);
    });
    let unknown = entry.counters;
    const entries: [string | null, CaseEntry][] = [];
    const attributed = Array.from(groups).filter(function ([ checkout ]) {
        return checkout !== null;
    });
    for (const [ checkout, observations ] of attributed) {
        unknown = countCases(observations, unknown, -1);
        entries.push([ checkout, {
            ...entry,
            observations,
            lastObservedAt: observations
                .map(function (item) {
                    return item.observedAt;
                })
                .reduce(latest, earliestTimestamp),
            counters: countCases(observations, noCases, 1)
        } ]);
    }
    if (
        Object.values(unknown).some(function (count) {
            return count > 0;
        })
    ) {
        entries.push([ null, { ...entry, counters: unknown, observations: groups.get(null) ?? [] } ]);
    }
    return entries;
}

function totalDuration(observations: readonly WorkObservation[]): number {
    return observations.reduce(function (total, sample) {
        return total + sample.value.durationMicroseconds;
    }, 0);
}

type WorkPartitions = {
    readonly samples: ReadonlyMap<string | null, readonly WorkObservation[]>;
    readonly verdicts: ReadonlyMap<string | null, WorkEntry['familyVerdicts']>;
};

function attributedWork(
    entry: WorkEntry,
    sources: WorkPartitions
): readonly (readonly [string, WorkEntry])[] {
    const { samples, verdicts } = sources;
    const checkouts = new Set([ ...samples.keys(), ...verdicts.keys() ]);
    const attributed = Array.from(checkouts).filter(function (checkout) {
        return checkout !== null;
    });
    return attributed.map(function (checkout) {
        const observations = samples.get(checkout) ?? [];
        return [ checkout, {
            ...entry,
            observations,
            count: observations.length,
            totalDurationMicroseconds: totalDuration(observations),
            familyVerdicts: verdicts.get(checkout) ?? [],
            lastObservedAt: null
        } ] as const;
    });
}

function remainingWork(entry: WorkEntry, attributed: readonly WorkEntry[], sources: WorkPartitions): WorkEntry {
    const count = attributed.reduce(function (remaining, work) {
        return remaining - work.count;
    }, entry.count);
    const total = attributed.reduce(function (remaining, work) {
        return remaining - work.totalDurationMicroseconds;
    }, entry.totalDurationMicroseconds);
    if (count < 0 || total < -Number.EPSILON * Math.max(1, entry.totalDurationMicroseconds) * entry.count) {
        throw new Error('Legacy duration counters are inconsistent with retained observations.');
    }
    return {
        ...entry,
        count,
        totalDurationMicroseconds: Math.max(0, total),
        familyVerdicts: sources.verdicts.get(null) ?? [],
        observations: sources.samples.get(null) ?? []
    };
}

function partitionWork(entry: WorkEntry, find: FindCheckout): readonly (readonly [string | null, WorkEntry])[] {
    const samples = partition(entry.observations, function (observation) {
        return observation.runId === null ? null : find(observation.runId);
    });
    const verdicts = partition(entry.familyVerdicts, function (verdict) {
        return find(verdict.runId);
    });
    const sources = { samples, verdicts };
    const entries = attributedWork(entry, sources);
    const unknown = remainingWork(
        entry,
        entries.map(function ([ , work ]) {
            return work;
        }),
        sources
    );
    return unknown.count > 0 || unknown.observations.length > 0 || unknown.familyVerdicts.length > 0
        ? [ ...entries, [ null, unknown ] ]
        : entries;
}

function combineCases(left: CaseEntry, right: CaseEntry): CaseEntry {
    return {
        ...left,
        lastObservedAt: latest(left.lastObservedAt, right.lastObservedAt),
        counters: {
            failed: left.counters.failed + right.counters.failed,
            passed: left.counters.passed + right.counters.passed,
            skipped: left.counters.skipped + right.counters.skipped,
            inconclusive: left.counters.inconclusive + right.counters.inconclusive
        },
        observations: [ ...left.observations, ...right.observations ]
    };
}

function combineWork(left: WorkEntry, right: WorkEntry): WorkEntry {
    return {
        ...left,
        count: left.count + right.count,
        totalDurationMicroseconds: left.totalDurationMicroseconds + right.totalDurationMicroseconds,
        observations: [ ...left.observations, ...right.observations ],
        familyVerdicts: [ ...left.familyVerdicts, ...right.familyVerdicts ]
    };
}

function combineEntries<T>(
    current: readonly T[],
    incoming: readonly T[],
    key: (entry: T) => string,
    combine: (left: T, right: T) => T
): readonly T[] {
    const entries = new Map(current.map(function (entry) {
        return [ key(entry), entry ];
    }));
    for (const entry of incoming) {
        const identity = key(entry);
        const previous = entries.get(identity);
        entries.set(identity, previous === undefined ? entry : combine(previous, entry));
    }
    return Array.from(entries.values());
}

function combineCheckout(
    existing: CheckoutHistory,
    cases: readonly CaseEntry[],
    work: readonly WorkEntry[]
): CheckoutHistory {
    return {
        checkout: existing.checkout,
        cases: combineEntries(existing.cases, cases, function (entry) {
            return caseIdentityKey(entry.identity);
        }, combineCases),
        durations: {
            ...existing.durations,
            entries: combineEntries(existing.durations.entries, work, function (entry) {
                return workIdentityKey(entry.work);
            }, combineWork)
        }
    };
}

function splitUnknownHistory(index: CompactHistory, unknown: CheckoutHistory, find: FindCheckout): CompactHistory {
    const cases = partition(
        unknown.cases.flatMap(function (entry) {
            return partitionCase(entry, find);
        }),
        function ([ checkout ]) {
            return checkout;
        }
    );
    const work = partition(
        unknown.durations.entries.flatMap(function (entry) {
            return partitionWork(entry, find);
        }),
        function ([ checkout ]) {
            return checkout;
        }
    );
    const histories = new Map(
        index
            .checkouts
            .filter(function (entry) {
                return entry.checkout !== null;
            })
            .map(function (entry) {
                return [ entry.checkout, entry ];
            })
    );
    const checkouts = new Set([ ...cases.keys(), ...work.keys() ]);
    for (const checkout of checkouts) {
        const previous = histories.get(checkout) ??
            { checkout, cases: [], durations: emptyDurationState(index.updatedAt) };
        const caseEntries = (cases.get(checkout) ?? []).map(function ([ , entry ]) {
            return entry;
        });
        const workEntries = (work.get(checkout) ?? []).map(function ([ , entry ]) {
            return entry;
        });
        histories.set(checkout, combineCheckout(previous, caseEntries, workEntries));
    }
    return { ...index, checkouts: Array.from(histories.values()) };
}

export function attributeUnknownHistory(index: CompactHistory, evidence: ReadonlyMap<string, string>): CompactHistory {
    const unknown = index.checkouts.find(function (history) {
        return history.checkout === null;
    });
    return unknown === undefined || evidence.size === 0
        ? index
        : splitUnknownHistory(index, unknown, checkoutOf.bind(null, evidence));
}

export function upgradeCompactHistory(legacy: LegacyCompactHistory): CompactHistory {
    const { summaries, receipts, updatedAt, cases, durations } = legacy;
    const evidence = new Map(summaries.flatMap(function (summary) {
        const [ origin ] = summary.origins;
        return origin !== undefined && summary.replayable && summary.origins.length === 1
            ? [ [ summary.id, origin.checkout ] as const ]
            : [];
    }));
    return attributeUnknownHistory({
        version: 2,
        summaries,
        receipts,
        updatedAt,
        checkouts: [ {
            checkout: null,
            cases: cases.map(function (entry) {
                const lastObservedAt = entry.observations.map(function (item) {
                    return item.observedAt;
                });
                return {
                    ...entry,
                    lastObservedAt: lastObservedAt.length === 0
                        ? updatedAt
                        : lastObservedAt.reduce(latest, earliestTimestamp)
                };
            }),
            durations: {
                ...durations,
                entries: durations.entries.map(function (entry) {
                    const saved = entry.observations.map(function (item) {
                        return item.value.observedAt;
                    });
                    return {
                        ...entry,
                        lastObservedAt: saved.length === 0 ? null : saved.reduce(latest, earliestTimestamp)
                    };
                })
            }
        } ]
    }, evidence);
}
