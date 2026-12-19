import { lstatSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { HistoryPolicy } from '../config/history-policy.ts';

export const admissionDirectory = 'storage-admission';
type BytePolicy = Pick<HistoryPolicy, 'lockTimeoutMilliseconds' | 'maxRunBytes' | 'maxStoreBytes'>;
export type StorageMutation = 'append' | 'create' | 'remove' | 'replace';
type WriteClaim = {
    readonly file: string;
    readonly temporary: string | null;
    readonly run: string | null;
    readonly bytes: number;
    readonly required: boolean;
    readonly mutation: StorageMutation;
};
const byteCount = z.number().int().nonnegative();
const settings = z.object({ maxRunBytes: byteCount, maxStoreBytes: byteCount, bytes: byteCount, sealed: z.literal(0) });
const storedFile = z.object({ bytes: byteCount, run: z.string().nullable() });
const coordinationEntries = new Set([
    admissionDirectory,
    'history.lock',
    'project-namespace.json',
    'project-id',
    'checkouts'
]);

type StorageBudgetFailure = { readonly limit: 'run' | 'store'; readonly bytes: number };

export class StorageBudgetError extends Error {
    public readonly limit: StorageBudgetFailure['limit'];

    public constructor(options: StorageBudgetFailure) {
        const { limit, bytes } = options;
        super(`Storage budget exceeded for ${limit}: cannot reserve ${bytes} bytes.`);
        this.name = 'StorageBudgetError';
        this.limit = limit;
    }
}

function transact<Value>(database: DatabaseSync, operation: () => Value): Value {
    database.exec('BEGIN IMMEDIATE');
    try {
        const value = operation();
        database.exec('COMMIT');
        return value;
    } catch (error: unknown) {
        database.exec('ROLLBACK');
        throw error;
    }
}

function initializeLedger(database: DatabaseSync, root: string, policy: BytePolicy): void {
    if (database.prepare("SELECT name FROM sqlite_schema WHERE name = 'store'").get() !== undefined) {
        return;
    }
    if (
        readdirSync(root).some(function containsEvidence(entry) {
            return !coordinationEntries.has(entry);
        })
    ) {
        throw new Error('Project store has evidence without storage accounting. Select a fresh runtimeStateDir.');
    }
    database.exec(`
        CREATE TABLE store (id INTEGER PRIMARY KEY CHECK (id = 1), maxRunBytes INTEGER NOT NULL,
            maxStoreBytes INTEGER NOT NULL, bytes INTEGER NOT NULL CHECK (bytes >= 0), sealed INTEGER NOT NULL);
        CREATE TABLE run (id TEXT PRIMARY KEY, bytes INTEGER NOT NULL CHECK (bytes >= 0));
        CREATE TABLE file (path TEXT PRIMARY KEY, run TEXT, bytes INTEGER NOT NULL CHECK (bytes >= 0));
        CREATE TABLE claim (path TEXT PRIMARY KEY, temporary TEXT, run TEXT, bytes INTEGER NOT NULL CHECK (bytes >= 0), credit INTEGER NOT NULL);
        CREATE TABLE completion (id TEXT PRIMARY KEY, bytes INTEGER NOT NULL CHECK (bytes >= 0));
    `);
    database.prepare('INSERT INTO store VALUES (1, ?, ?, 0, 0)').run(policy.maxRunBytes, policy.maxStoreBytes);
}

function inspectFileBytes(file: string): number | null {
    const status = lstatSync(file, { throwIfNoEntry: false });
    if (status === undefined) {
        return null;
    }
    if (!status.isFile()) {
        throw new Error(`Invalid stored evidence file: ${file}`);
    }
    return status.size;
}

export function withStorageLedger<Value>(
    root: string,
    policy: BytePolicy,
    operation: (database: DatabaseSync) => Value
): Value {
    const ledgerFile = path.join(root, admissionDirectory, 'ledger.sqlite');
    inspectFileBytes(ledgerFile);
    const database = new DatabaseSync(ledgerFile, { timeout: policy.lockTimeoutMilliseconds });
    try {
        return transact(database, function updateLedger() {
            initializeLedger(database, root, policy);
            const current = settings.parse(database.prepare('SELECT * FROM store WHERE id = 1').get());
            if (current.maxRunBytes !== policy.maxRunBytes || current.maxStoreBytes !== policy.maxStoreBytes) {
                throw new Error('Project store byte limits differ from the requested policy.');
            }
            return operation(database);
        });
    } finally {
        database.close();
    }
}

function readFileEntry(database: DatabaseSync, file: string): z.output<typeof storedFile> | undefined {
    return storedFile.optional().parse(database.prepare('SELECT run, bytes FROM file WHERE path = ?').get(file));
}

function updateRunBytes(database: DatabaseSync, run: string | null, delta: number): void {
    if (run !== null) {
        database.prepare('INSERT OR IGNORE INTO run VALUES (?, 0)').run(run);
        database.prepare('UPDATE run SET bytes = bytes + ? WHERE id = ?').run(delta, run);
        database.prepare('DELETE FROM run WHERE id = ? AND bytes = 0').run(run);
    }
}

function readRunBytes(database: DatabaseSync, run: string, account: 'completion' | 'run'): number {
    const statement = account === 'run'
        ? 'SELECT bytes FROM run WHERE id = ?'
        : 'SELECT bytes FROM completion WHERE id = ?';
    return z.object({ bytes: byteCount }).optional().parse(database.prepare(statement).get(run))?.bytes ?? 0;
}

function reserveBytes(database: DatabaseSync, run: string | null, bytes: number, credit: number): void {
    const store = settings.parse(database.prepare('SELECT * FROM store WHERE id = 1').get());
    if (bytes - credit > store.maxStoreBytes - store.bytes) {
        throw new StorageBudgetError({ limit: 'store', bytes });
    }
    if (run !== null && bytes - credit > store.maxRunBytes - readRunBytes(database, run, 'run')) {
        throw new StorageBudgetError({ limit: 'run', bytes });
    }
    database.prepare('UPDATE store SET bytes = bytes + ?').run(bytes - credit);
    updateRunBytes(database, run, bytes - credit);
}

export function assignCompletionSpace(database: DatabaseSync, run: string, bytes: number): void {
    const previous = readRunBytes(database, run, 'completion');
    reserveBytes(database, run, bytes - previous, 0);
    if (bytes === 0) {
        database.prepare('DELETE FROM completion WHERE id = ?').run(run);
    } else {
        database.prepare('INSERT OR REPLACE INTO completion VALUES (?, ?)').run(run, bytes);
    }
}

export function claimStorageWrite(database: DatabaseSync, root: string, claim: WriteClaim): boolean {
    const { file, temporary, run, bytes } = claim;
    if (database.prepare('SELECT path FROM claim WHERE path = ?').get(file) !== undefined) {
        throw new Error(`Storage write already pending for ${file}.`);
    }
    const previous = readFileEntry(database, file);
    if (inspectFileBytes(path.join(root, file)) !== (previous?.bytes ?? null)) {
        database.exec('UPDATE store SET sealed = 1');
        return false;
    }
    if (claim.mutation === 'create' && previous !== undefined) {
        throw Object.assign(new Error(`Evidence file already exists: ${file}`), { code: 'EEXIST' });
    }
    if (claim.mutation === 'append' && (previous === undefined || previous.run !== run)) {
        throw new Error(`Capture is unavailable to this writer: ${file}`);
    }
    const credit = run === null || !claim.required ? 0 : Math.min(readRunBytes(database, run, 'completion'), bytes);
    reserveBytes(database, run, bytes, credit);
    database.prepare('INSERT INTO claim VALUES (?, ?, ?, ?, ?)').run(file, temporary, run, bytes, credit);
    if (credit > 0) {
        database.prepare('UPDATE completion SET bytes = bytes - ? WHERE id = ?').run(credit, run);
    }
    return true;
}

type WriteSettlement = 'appended' | 'published' | 'removed' | 'unchanged';

export function settleStorageWrite(
    database: DatabaseSync,
    root: string,
    claim: WriteClaim,
    outcome: WriteSettlement,
    retainedBy: string | null
): boolean {
    const { file, temporary, run, bytes } = claim;
    const previous = readFileEntry(database, file);
    const expected = {
        published: bytes,
        appended: (previous?.bytes ?? 0) + bytes,
        removed: null,
        unchanged: previous?.bytes ?? null
    };
    if (
        inspectFileBytes(path.join(root, file)) !== expected[outcome] ||
        temporary !== null && inspectFileBytes(path.join(root, temporary)) !== null
    ) {
        database.exec('UPDATE store SET sealed = 1');
        return false;
    }
    const released = outcome === 'removed' || outcome === 'published' ? previous?.bytes ?? 0 : 0;
    const unused = outcome === 'published' || outcome === 'appended' ? 0 : bytes;
    const { credit } = z.object({ credit: byteCount }).parse(
        database.prepare('SELECT credit FROM claim WHERE path = ?').get(file)
    );
    const restored = outcome === 'unchanged' ? credit : Math.min(credit, released);
    database.prepare('UPDATE store SET bytes = bytes - ?').run(released + unused - restored);
    updateRunBytes(database, run, restored - unused);
    if (restored > 0) {
        database.prepare('UPDATE completion SET bytes = bytes + ? WHERE id = ?').run(restored, run);
    }
    if (previous !== undefined) {
        updateRunBytes(database, previous.run, -released);
    }
    if (outcome === 'published') {
        database.prepare('INSERT OR REPLACE INTO file VALUES (?, ?, ?)').run(file, retainedBy, bytes);
        if (run !== retainedBy) {
            updateRunBytes(database, run, -bytes);
            updateRunBytes(database, retainedBy, bytes);
        }
    } else if (outcome === 'appended') {
        database.prepare('UPDATE file SET bytes = bytes + ? WHERE path = ?').run(bytes, file);
    } else if (outcome === 'removed') {
        database.prepare('DELETE FROM file WHERE path = ?').run(file);
    }
    database.prepare('DELETE FROM claim WHERE path = ?').run(file);
    return true;
}
