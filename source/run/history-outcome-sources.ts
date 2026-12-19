import type { OutcomeSources } from '../run-record-header.ts';
import type { DurationContribution } from './duration-history-storage.ts';
import type { HistoryRecord } from './history-record.ts';
import { observeDurations, recordDurationContributions } from './history-outcomes.ts';

type MergedRecord = Extract<HistoryRecord, { readonly kind: 'merged'; }>;
type CheckoutOutcomes = {
    readonly record: HistoryRecord;
    readonly durations: readonly DurationContribution[];
};
type ShardOutcomes = {
    readonly perTest: MergedRecord['result']['perTest'];
    readonly durations: readonly DurationContribution[];
};

function unanimousCheckout(record: MergedRecord): string | null {
    const [ first ] = record.origins;
    if (first === undefined || record.lineage?.length !== record.origins.length) {
        return null;
    }
    const unanimous = record.origins.every(function (origin) {
        return origin.checkout === first.checkout && origin.project === first.project;
    });
    return unanimous ? first.checkout : null;
}

function compactSingleCheckout(origins: HistoryRecord['origins']): string | null {
    const [ origin ] = origins;
    return origin !== undefined && origins.length === 1 ? origin.checkout : null;
}

export function recordedCheckout(record: HistoryRecord): string | null {
    return record.kind === 'single'
        ? record.origin?.checkout ?? compactSingleCheckout(record.origins)
        : unanimousCheckout(record);
}

function collectShardOutcomes(
    record: MergedRecord,
    sources: NonNullable<OutcomeSources>
): ReadonlyMap<string | null, ShardOutcomes> {
    const groups = new Map<string | null, ShardOutcomes>();
    let offset = 0;
    for (const source of sources) {
        const outcomes = record.result.perTest.slice(offset, offset + source.outcomeCount);
        offset += source.outcomeCount;
        const previous = groups.get(source.checkout);
        groups.set(source.checkout, {
            perTest: [ ...previous?.perTest ?? [], ...outcomes ],
            durations: [
                ...previous?.durations ?? [],
                ...observeDurations(outcomes, record.startedAt, source.metadata)
            ]
        });
    }
    return groups;
}

export function partitionRecordOutcomes(record: HistoryRecord): ReadonlyMap<string | null, CheckoutOutcomes> {
    if (record.status !== 'completed') {
        return new Map();
    }
    if (record.kind === 'merged' && record.outcomeSources !== null) {
        return new Map(Array.from(collectShardOutcomes(record, record.outcomeSources), function ([ checkout, source ]) {
            return [ checkout, {
                record: { ...record, result: { ...record.result, perTest: source.perTest } },
                durations: source.durations
            } ];
        }));
    }
    return new Map([ [ recordedCheckout(record), { record, durations: recordDurationContributions(record) } ] ]);
}
