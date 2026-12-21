import path from 'node:path';
import { withRunIdentity } from '../execution-ownership.ts';
import type { HistoryPolicy } from '../config/history-policy.ts';
import type { HistoryStorage } from './history-storage-types.ts';
import { emptyCompactHistory, hasProvisionalRunHistory, ingestCompactRecord } from './compact-history.ts';
import { compactHistorySchema, legacyCompactHistorySchema, type CompactHistory } from './compact-history-schema.ts';
import { upgradeCompactHistory } from './legacy-compact-history.ts';
import { historyRecordSchema, type HistoryRecord } from './history-record.ts';
import { cacheLastPublishedSnapshot } from './published-snapshot.ts';
import { historyStateError, HistoryReadError, parseHistoryJson, parsedSchemaVersion } from './history-state-error.ts';

const snapshots = cacheLastPublishedSnapshot<CompactHistory>();

const corruptIndex = 'Compact history index is corrupt. Run overkill history compact to repair it.';

function assertReadableIndexVersion(value: unknown): void {
    const version = parsedSchemaVersion(value);
    const supported = compactHistorySchema.shape.version.value;
    if (version !== null && version !== supported && version !== legacyCompactHistorySchema.shape.version.value) {
        const action = version < supported
            ? 'Run overkill history compact to rebuild it.'
            : 'Use a compatible Overkill version.';
        throw new HistoryReadError(`Unsupported history schema version ${version}. ${action}`, {}, 'unsupported');
    }
}

export function decodeHistoryIndex(content: string): CompactHistory {
    const value = parseHistoryJson(content, corruptIndex);
    assertReadableIndexVersion(value);
    if (parsedSchemaVersion(value) === legacyCompactHistorySchema.shape.version.value) {
        try {
            return upgradeCompactHistory(legacyCompactHistorySchema.parse(value));
        } catch (error: unknown) {
            throw new HistoryReadError(corruptIndex, { cause: error }, 'corrupt');
        }
    }
    const decoded = compactHistorySchema.safeParse(value);
    if (!decoded.success) {
        throw new HistoryReadError(corruptIndex, { cause: decoded.error }, 'corrupt');
    }
    return decoded.data;
}

async function readHistoryIndexFile(
    store: Pick<HistoryStorage, 'read'>,
    file: string
): Promise<string | null> {
    try {
        return await store.read(file);
    } catch (error: unknown) {
        throw new HistoryReadError('Cannot read the compact history index.', { cause: error }, 'unreadable');
    }
}

export async function readHistoryIndex(
    store: Pick<HistoryStorage, 'read'>,
    directory: string
): Promise<CompactHistory | null> {
    const file = path.join(directory, 'history', 'index.json');
    const content = await readHistoryIndexFile(store, file);
    return content === null ? null : snapshots.match(file, content) ?? decodeHistoryIndex(content);
}

export async function readRequiredHistoryIndex(
    store: Pick<HistoryStorage, 'read'>,
    directory: string
): Promise<CompactHistory> {
    const index = await readHistoryIndex(store, directory);
    if (index === null) {
        throw new HistoryReadError(
            'Compact history index is missing. Run overkill history compact to repair it.',
            {},
            'missing'
        );
    }
    return index;
}

export async function readCompactHistory(
    store: Pick<HistoryStorage, 'read'>,
    directory: string
): Promise<CompactHistory | null> {
    try {
        return await readHistoryIndex(store, directory);
    } catch (error: unknown) {
        if (error instanceof HistoryReadError && error.reason() === 'unsupported') {
            throw error;
        }
        throw historyStateError(error instanceof HistoryReadError ? error.cause : error);
    }
}

type HistoryUpdateContext = {
    readonly directory: string;
    readonly policy: HistoryPolicy;
    readonly now: string;
    readonly testFamily: string;
};

export async function publishRunHistory(
    store: HistoryStorage,
    record: HistoryRecord,
    context: HistoryUpdateContext
): Promise<void> {
    if (record.request.recordForMerge) {
        return;
    }
    const { directory, policy, now, testFamily } = context;
    await withRunIdentity(record, async function persistRunHistory() {
        await store.withLock(async function commitHistory() {
            const previous = await readCompactHistory(store, directory);
            if (previous !== null && hasProvisionalRunHistory(previous, record, testFamily)) {
                return;
            }
            const next = ingestCompactRecord(previous ?? emptyCompactHistory(now), record, { policy, now, testFamily });
            const index = compactHistorySchema.parse(next);
            const file = path.join(directory, 'history', 'index.json');
            const content = `${JSON.stringify(index)}\n`;
            await store.write(file, content);
            snapshots.remember(file, content, index);
        });
    });
}

export async function readRequiredCompactHistory(
    store: Pick<HistoryStorage, 'read'>,
    directory: string
): Promise<CompactHistory> {
    const history = await readCompactHistory(store, directory);
    if (history === null) {
        throw historyStateError('Compact history is missing.');
    }
    return history;
}

export async function updateCompactHistory(
    store: HistoryStorage,
    input: unknown,
    context: HistoryUpdateContext
): Promise<void> {
    await publishRunHistory(store, historyRecordSchema.parse(input), context);
}
