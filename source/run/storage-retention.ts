import path from 'node:path';
import lockfile from 'proper-lockfile';
import type { FileStore } from '../file-store.ts';
import { readHistoryIndex } from './history-storage.ts';
import type { HistoryRecord } from './history-record.ts';
import { parseOwnedHistoryRecord } from './history-retention-metadata.ts';
import { checkHistoryMaintenanceBudget } from './history-maintenance-budget.ts';
import { corpusIndexSchema } from './property-corpus-storage.ts';
import { registerCompletedEvidence, type StorageLedger } from './storage-ledger.ts';

export type ReclamationCandidate = {
    readonly kind: 'artifact' | 'corpus' | 'record';
    readonly file: string;
    readonly owner: string | null;
};

function orderedCompletedRuns(ledger: StorageLedger, replaySource: string | null): readonly string[] {
    const pins = new Set([
        replaySource,
        ...Object.values(ledger.owners).flatMap(function (owner) {
            return owner.pins;
        })
    ]);
    return Object
        .values(ledger.completed)
        .filter(function (run) {
            return !pins.has(run.id) && ledger.owners[`run:${run.id}`] === undefined;
        })
        .toSorted(function (left, right) {
            const difference = Date.parse(left.startedAt) - Date.parse(right.startedAt);
            return difference === 0 ? left.id.localeCompare(right.id) : difference;
        })
        .map(function (run) {
            return run.id;
        });
}

function ownedFiles(ledger: StorageLedger): ReadonlyMap<string | null, readonly string[]> {
    const files = new Map<string | null, string[]>();
    for (const [ key, entry ] of Object.entries(ledger.files)) {
        const paths = files.get(entry.run) ?? [];
        paths.push(key.slice('file:'.length));
        files.set(entry.run, paths);
    }
    for (const paths of files.values()) {
        paths.sort(function byName(left, right) {
            return left.localeCompare(right);
        });
    }
    return files;
}

async function* unreferencedWitnesses(
    root: string,
    run: string,
    files: readonly string[],
    read: FileStore['read']
): AsyncGenerator<ReclamationCandidate> {
    const directory = path.join('witnesses', run) + path.sep;
    const witnesses = files.filter(function (file) {
        return file.startsWith(directory);
    });
    if (witnesses.length === 0) {
        return;
    }
    const recordPath = path.join(root, 'runs', `${run}.json`);
    const content = await read(recordPath);
    if (content !== null && parseOwnedHistoryRecord(content, recordPath).detail !== 'compact') {
        return;
    }
    for (const file of witnesses) {
        yield { kind: 'artifact', file, owner: run };
    }
}

function isManagedCorpusEntry(file: string): boolean {
    const portable = file.split(path.sep).join('/');
    return /^corpus\/[a-f0-9]{64}\/inputs\/[a-f0-9]{64}\.json$/u.test(portable);
}

function* localCorpusCandidates(ledger: StorageLedger): Generator<ReclamationCandidate> {
    for (const [ key, entry ] of Object.entries(ledger.files)) {
        const file = key.slice('file:'.length);
        if (entry.run !== null && ledger.owners[`run:${entry.run}`] === undefined && isManagedCorpusEntry(file)) {
            yield { kind: 'corpus', file, owner: null };
        }
    }
}

type CorpusLock = (partition: string) => Promise<() => Promise<void>>;

async function tryCorpusLock(partition: string, lock: CorpusLock): Promise<(() => Promise<void>) | null> {
    try {
        return await lock(partition);
    } catch (error: unknown) {
        if (error instanceof Error && Reflect.get(error, 'code') === 'ELOCKED') {
            return null;
        }
        throw error;
    }
}

async function isUnreferencedEntry(partition: string, file: string, read: FileStore['read']): Promise<boolean> {
    const content = await read(path.join(partition, 'index.json'));
    if (content === null) {
        return false;
    }
    const name = path.basename(file);
    const index = corpusIndexSchema.parse(JSON.parse(content));
    return index.entries.every(function referencesAnotherEntry(entry) {
        return `${entry.id}.json` !== name;
    });
}

async function unlockOnReference(
    partition: string,
    file: string,
    read: FileStore['read'],
    release: () => Promise<void>
): Promise<(() => Promise<void>) | null> {
    await using ownedLease = new AsyncDisposableStack();
    ownedLease.defer(release);
    if (!await isUnreferencedEntry(partition, file, read)) {
        return null;
    }
    const transferredLease = ownedLease.move();
    return transferredLease.disposeAsync.bind(transferredLease);
}

export async function acquireUnreferencedCorpusEntry(
    root: string,
    file: string,
    read: FileStore['read'],
    lock: CorpusLock
): Promise<(() => Promise<void>) | null> {
    const parent = path.dirname(file);
    const partition = path.join(root, path.dirname(parent));
    const release = await tryCorpusLock(partition, lock);
    return release === null ? null : await unlockOnReference(partition, file, read, release);
}

export async function lockUnreferencedCorpusEntry(
    root: string,
    file: string,
    read: FileStore['read']
): Promise<(() => Promise<void>) | null> {
    return await acquireUnreferencedCorpusEntry(root, file, read, lockfile.lock);
}

function* completedRunCandidates(run: string, files: readonly string[]): Generator<ReclamationCandidate> {
    const directory = path.join('runs', run) + path.sep;
    for (const file of files) {
        if (file.startsWith(directory) && path.basename(file) !== 'retention.json') {
            yield { kind: 'artifact', file, owner: run };
        }
    }
    yield { kind: 'record', file: path.join('runs', `${run}.json`), owner: null };
}

export async function* readReclamationCandidates(
    root: string,
    ledger: StorageLedger,
    replaySource: string | null,
    read: FileStore['read']
): AsyncGenerator<ReclamationCandidate> {
    const completed = orderedCompletedRuns(ledger, replaySource);
    const files = ownedFiles(ledger);
    for (const run of completed) {
        checkHistoryMaintenanceBudget();
        yield* completedRunCandidates(run, files.get(run) ?? []);
    }
    for (const run of completed) {
        checkHistoryMaintenanceBudget();
        yield* unreferencedWitnesses(root, run, files.get(run) ?? [], read);
    }
    yield* localCorpusCandidates(ledger);
}

function* unregisteredRunIds(ledger: StorageLedger): Generator<string> {
    for (const key of Object.keys(ledger.files)) {
        const file = key.slice('file:'.length);
        const id = path.basename(file, '.json');
        if (
            path.dirname(file) === 'runs' && file.endsWith('.json') &&
            ledger.completed[`run:${id}`] === undefined
        ) {
            yield id;
        }
    }
}

async function readCompletedReceipts(root: string, read: FileStore['read']): Promise<ReadonlySet<string>> {
    const index = await readHistoryIndex({ read }, root);
    const receipts = new Set<string>();
    if (index === null) {
        return receipts;
    }
    for (const receipt of index.receipts) {
        if (receipt.state === 'completed') {
            receipts.add(receipt.id);
        }
    }
    return receipts;
}

function committedRecord(record: HistoryRecord, hasReceipt: boolean): boolean {
    return record.status === 'completed' && (hasReceipt || record.request.recordForMerge);
}

export async function recoverCompletedEvidence(
    root: string,
    ledger: StorageLedger,
    read: FileStore['read']
): Promise<StorageLedger> {
    const receipts = await readCompletedReceipts(root, read);
    let recovered = ledger;
    for (const id of unregisteredRunIds(ledger)) {
        const file = path.join(root, 'runs', `${id}.json`);
        const record = parseOwnedHistoryRecord(await read(file) ?? 'null', file);
        if (committedRecord(record, receipts.has(id))) {
            recovered = registerCompletedEvidence(recovered, { id, startedAt: record.startedAt }).ledger;
        }
    }
    return recovered;
}

type CompletedEvidence = { readonly id: string; readonly startedAt: string; };

export async function readCompletedEvidence(
    root: string,
    id: string,
    store: Pick<FileStore, 'read'>
): Promise<CompletedEvidence | null> {
    const file = path.join(root, 'runs', `${id}.json`);
    const content = await store.read(file);
    if (content === null) {
        return null;
    }
    const record = parseOwnedHistoryRecord(content, file);
    if (record.status !== 'completed') {
        return null;
    }
    const index = await readHistoryIndex(store, root);
    const committed = index?.receipts.some(function isReceiptForRun(receipt) {
        return receipt.id === id && receipt.state === 'completed';
    }) === true;
    return committed || record.request.recordForMerge ? { id, startedAt: record.startedAt } : null;
}
