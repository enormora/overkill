import { hostname } from 'node:os';
import { readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { inspectStorePath } from './project-store-location.ts';
import { checkHistoryMaintenanceBudget } from './history-maintenance-budget.ts';
import {
    inspectFileBytes,
    observePublication,
    storageCoordinationEntries,
    releaseRunSpace,
    settleRecoveredAppend,
    settleStorageWrite,
    type EvidenceWriter,
    type StorageLedger,
    type WriteClaim
} from './storage-ledger.ts';

export function currentEvidenceWriter(): EvidenceWriter {
    return { host: hostname(), pid: process.pid };
}

export function hasExited(writer: EvidenceWriter): boolean {
    const current = currentEvidenceWriter();
    if (current.host !== writer.host || current.pid === writer.pid) {
        return false;
    }
    try {
        process.kill(writer.pid, 0);
        return false;
    } catch (error: unknown) {
        return error instanceof Error && Reflect.get(error, 'code') === 'ESRCH';
    }
}

export async function inspectFileIdentity(file: string): Promise<string | null> {
    const status = await inspectStorePath(file);
    if (status === null) {
        return null;
    }
    if (!status.isFile()) {
        throw new Error(`Invalid stored evidence file: ${file}`);
    }
    return `${status.dev}:${status.ino}`;
}

function isJournalPath(file: string): boolean {
    return file !== '' && file !== '..' && !file.startsWith(`..${path.sep}`);
}

async function verifyJournalParents(root: string, file: string): Promise<void> {
    let directory = root;
    const parents = file.split(path.sep).slice(0, -1);
    for (const child of parents) {
        directory = path.join(directory, child);
        const status = await inspectStorePath(directory);
        if (status?.isDirectory() === false) {
            throw new Error('Invalid storage journal directory.');
        }
    }
}

async function recoveryPath(root: string, file: string): Promise<string> {
    const target = path.resolve(root, file);
    if (!isJournalPath(file) || path.relative(root, target) !== file) {
        throw new Error('Invalid storage journal path.');
    }
    await verifyJournalParents(root, file);
    return target;
}

type JournalClaim = Readonly<StorageLedger['claims'][string]>;
type Journal = NonNullable<JournalClaim['journal']>;
type RecoveredPublication = 'inconsistent' | 'published' | 'removed' | 'unchanged';

function identifyPublication(journal: Journal, actual: string | null): RecoveredPublication {
    if (actual === null && journal.mutation === 'remove') {
        return 'removed';
    }
    if (actual !== null && actual === journal.staged) {
        return 'published';
    }
    return actual === journal.previous ? 'unchanged' : 'inconsistent';
}

async function removeVerifiedTemporary(root: string, file: string, bytes: number): Promise<boolean> {
    const target = await recoveryPath(root, file);
    const retained = await inspectFileBytes(target) ?? 0;
    if (retained > bytes) {
        return false;
    }
    await rm(target, { force: true });
    return true;
}

async function discardAbandonedTemporary(root: string, claim: WriteClaim): Promise<boolean> {
    const { file, temporary, bytes } = claim;
    if (temporary === null) {
        return true;
    }
    if (!temporary.startsWith(`${file}.`) || !temporary.endsWith('.tmp')) {
        return false;
    }
    return await removeVerifiedTemporary(root, temporary, bytes);
}

type AbandonedWrite = { readonly claim: WriteClaim; readonly journal: Journal; };

async function recoverPublication(
    root: string,
    ledger: StorageLedger,
    write: AbandonedWrite
): Promise<StorageLedger> {
    const { claim, journal } = write;
    const target = await recoveryPath(root, claim.file);
    const identity = await inspectFileIdentity(target);
    const outcome = identifyPublication(journal, identity);
    if (outcome === 'inconsistent' || !await discardAbandonedTemporary(root, claim)) {
        return { ...ledger, sealed: true };
    }
    if (journal.mutation === 'append') {
        return settleRecoveredAppend(ledger, claim, await inspectFileBytes(target)).ledger;
    }
    const observed = await observePublication(root, claim);
    return settleStorageWrite(ledger, { claim, outcome, retainedBy: journal.retainedBy }, observed).ledger;
}

async function recoverClaim(
    root: string,
    ledger: StorageLedger,
    key: string,
    entry: JournalClaim
): Promise<StorageLedger> {
    const { journal, temporary, run, bytes } = entry;
    if (journal === null || !hasExited(journal.writer)) {
        return ledger;
    }
    const file = key.slice('file:'.length);
    const claim: WriteClaim = { file, temporary, run, bytes, required: false, mutation: journal.mutation };
    return await recoverPublication(root, ledger, { claim, journal });
}

function releaseAbandonedRuns(ledger: StorageLedger): StorageLedger {
    const pending = new Set(
        Object.values(ledger.claims).map(function claimOwner(entry) {
            return entry.run;
        })
    );
    let current = ledger;
    for (const [ key, owner ] of Object.entries(ledger.owners)) {
        checkHistoryMaintenanceBudget();
        const run = key.slice('run:'.length);
        if (!pending.has(run) && hasExited(owner)) {
            current = releaseRunSpace(current, run).ledger;
        }
    }
    return current;
}

export async function reconcileStorageClaims(root: string, ledger: StorageLedger): Promise<StorageLedger> {
    let current = ledger;
    for (const [ key, entry ] of Object.entries(ledger.claims)) {
        checkHistoryMaintenanceBudget();
        current = await recoverClaim(root, current, key, entry);
        if (current.sealed) {
            return current;
        }
    }
    return releaseAbandonedRuns(current);
}

type FileAccounts = ReadonlyMap<string, StorageLedger['files'][string]>;

async function verifyTrackedFile(root: string, target: string, expected: FileAccounts): Promise<void> {
    const relative = path.relative(root, target);
    const key = `file:${relative}`;
    const tracked = expected.get(key);
    const actual = await inspectFileBytes(target);
    if (actual === null || tracked?.bytes !== actual) {
        throw new Error(`Project store accounting differs from stored evidence: ${relative}`);
    }
}

async function verifyDirectory(root: string, directory: string, expected: FileAccounts): Promise<number> {
    const entries = await readdir(directory, { withFileTypes: true });
    let tracked = 0;
    for (const entry of entries) {
        const target = path.join(directory, entry.name);
        if (directory !== root || !storageCoordinationEntries.has(entry.name)) {
            if (entry.isDirectory()) {
                tracked += await verifyDirectory(root, target, expected);
            } else {
                await verifyTrackedFile(root, target, expected);
                tracked += 1;
            }
        }
    }
    return tracked;
}

export async function assertStorageInventory(root: string, ledger: StorageLedger): Promise<void> {
    const expected = new Map(Object.entries(ledger.files));
    const observed = await verifyDirectory(root, root, expected);
    if (observed !== expected.size) {
        throw new Error('Tracked project evidence is missing from the store.');
    }
    const held = [ ...Object.values(ledger.completion), ...Object.values(ledger.captures) ];
    const total = Object.values(ledger.files).reduce(function sumFileBytes(bytes, entry) {
        return bytes + entry.bytes;
    }, 0);
    if (ledger.bytes !== total || held.length > 0) {
        throw new Error('Project store has unresolved storage reservations.');
    }
}

const legacyOwnerSchema = z.strictObject({ host: z.string(), pid: z.number().int().positive() });

async function readLegacyOwner(root: string, id: string): Promise<EvidenceWriter | null> {
    const file = await recoveryPath(root, path.join('active-runs', `${id}.json`));
    if (await inspectFileBytes(file) === null) {
        return null;
    }
    const content = await readFile(file, 'utf8');
    return legacyOwnerSchema.parse(JSON.parse(content));
}

function isRecoverableLegacyRun(ledger: StorageLedger, key: string, id: string): boolean {
    return /^[A-Za-z0-9_-]+$/u.test(id) && ledger.owners[key] === undefined &&
        Object.values(ledger.claims).every(function unrelatedClaim(claim) {
            return claim.run !== id;
        });
}

async function recoverLegacyRun(root: string, ledger: StorageLedger, key: string): Promise<StorageLedger> {
    const id = key.slice('run:'.length);
    if (!isRecoverableLegacyRun(ledger, key, id)) {
        return ledger;
    }
    const owner = await readLegacyOwner(root, id);
    return owner !== null && hasExited(owner) ? releaseRunSpace(ledger, id).ledger : ledger;
}

export async function reconcileLegacyReservations(root: string, ledger: StorageLedger): Promise<StorageLedger> {
    if (ledger.sealed || ledger.retention !== null) {
        return ledger;
    }
    const keys = new Set([ ...Object.keys(ledger.completion), ...Object.keys(ledger.captures) ]);
    let current = ledger;
    for (const key of keys) {
        current = await recoverLegacyRun(root, current, key);
    }
    return current;
}
