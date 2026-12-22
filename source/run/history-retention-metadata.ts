import path from 'node:path';
import { z } from 'zod';
import type { HistoryOptions } from './history-types.ts';
import type { CompactHistory } from './compact-history-schema.ts';
import type { HistoryStorage } from './history-storage-types.ts';
import { historyStateError } from './history-state-error.ts';
import { parseStoredHistoryRecord, type HistoryRecord } from './history-record.ts';
import { historyRunStatus } from './history-outcomes.ts';
import { cacheLastPublishedSnapshot } from './published-snapshot.ts';

const millisecondsPerDay = 86_400_000;
const maximumCachedRecordLength = 65_536;
export const manifestSchema = z.object({
    version: z.literal(1),
    detail: z.enum([ 'compact', 'detailed' ]).default('detailed'),
    id: z.string(),
    startedAt: z.iso.datetime({ offset: true }),
    status: z.enum([ 'passed', 'failed', 'runner-error', 'interrupted', 'inconclusive' ])
});

export type Metadata = Readonly<z.output<typeof manifestSchema>>;
type RecordRetention = { readonly metadata: Metadata; readonly requiresReceipt: boolean; };
const publishedRetention = cacheLastPublishedSnapshot<RecordRetention>();

export type RecordCatalogInput = {
    readonly store: HistoryStorage;
    readonly runs: string;
    readonly index: CompactHistory;
    readonly policy: HistoryOptions['config']['history'];
    readonly now: string;
};
export async function artifactMetadata(
    store: HistoryStorage,
    target: string,
    fallback: Metadata | undefined,
    name: string
): Promise<Metadata> {
    const source = await store.read(path.join(target, 'retention.json'));
    const value: unknown = source === null ? fallback : JSON.parse(source);
    if (value === undefined) {
        throw new Error(`Missing artifact retention metadata: ${target}`);
    }
    const parsed = manifestSchema.parse(value);
    if (parsed.id !== name) {
        throw new Error(`Artifact identity does not match path: ${target}`);
    }

    return parsed;
}

function assertRecordCommitted(retention: RecordRetention, input: RecordCatalogInput): void {
    if (!retention.requiresReceipt) {
        return;
    }
    const { id, startedAt } = retention.metadata;
    const cutoff = Date.parse(input.now) - input.policy.staleIdentityRetentionDays * millisecondsPerDay;
    if (Date.parse(startedAt) < cutoff) {
        return;
    }
    const receipt = input.index.receipts.find(function (value) {
        return value.id === id;
    });
    if (receipt?.state !== 'completed') {
        throw historyStateError(`Run ${id} has an incomplete history commit.`);
    }
}
export function parseOwnedHistoryRecord(source: string, recordPath: string): HistoryRecord {
    const record = parseStoredHistoryRecord(source);
    if (path.basename(recordPath) !== `${record.id}.json`) {
        throw new Error(`Record identity does not match path: ${recordPath}`);
    }
    return record;
}

function describeRecordRetention(record: HistoryRecord): RecordRetention {
    return {
        metadata: manifestSchema.parse({
            version: 1,
            detail: record.detail,
            id: record.id,
            startedAt: record.startedAt,
            status: historyRunStatus(record)
        }),
        requiresReceipt: record.status === 'completed' && !record.request.recordForMerge
    };
}

export function rememberPublishedRecordRetention(file: string, content: string, record: HistoryRecord): void {
    if (
        record.detail === 'compact' && record.status === 'completed' &&
        path.basename(file) === `${record.id}.json` && content.length <= maximumCachedRecordLength
    ) {
        publishedRetention.remember(file, content, describeRecordRetention(record));
    }
}

export async function recordMetadata(input: RecordCatalogInput, recordPath: string): Promise<Metadata> {
    const content = await input.store.read(recordPath);
    const retention = publishedRetention.match(recordPath, content) ??
        describeRecordRetention(parseOwnedHistoryRecord(content ?? 'null', recordPath));
    assertRecordCommitted(retention, input);
    return retention.metadata;
}
