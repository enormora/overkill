import { createHash } from 'node:crypto';
import { constants, open, readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { inspectStorePath } from './project-store-location.ts';
import { hasExited, inspectFileIdentity } from './storage-identity.ts';
import { checkHistoryMaintenanceBudget } from './history-maintenance-budget.ts';
import {
    describeFileIdentity,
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

type InventoryEntry = { readonly name: string; readonly isDirectory: () => boolean; };
export type StorageRecoveryRuntime = {
    readonly status: (file: string) => Promise<{ readonly isDirectory: () => boolean; } | null>;
    readonly identity: typeof inspectFileIdentity;
    readonly bytes: typeof inspectFileBytes;
    readonly observe: typeof observePublication;
    readonly names: (directory: string) => Promise<readonly InventoryEntry[]>;
    readonly read: (file: string) => Promise<string>;
    readonly digest: (file: string, identity: string, bytes: number) => Promise<string | null>;
    readonly remove: (file: string) => Promise<void>;
    readonly exited: typeof hasExited;
};

export const nodeStorageRecovery: StorageRecoveryRuntime = {
    status: inspectStorePath,
    identity: inspectFileIdentity,
    bytes: inspectFileBytes,
    observe: observePublication,
    async names(directory) {
        return await readdir(directory, { withFileTypes: true });
    },
    async read(file) {
        return await readFile(file, 'utf8');
    },
    async digest(file, identity, bytes) {
        await using evidence = await open(file, constants.O_NONBLOCK);
        const status = await evidence.stat();
        if (!status.isFile() || status.size !== bytes || describeFileIdentity(status) !== identity) {
            return null;
        }
        const digest = createHash('sha256');
        const chunks: AsyncIterable<Buffer> = evidence.createReadStream({ autoClose: false, end: bytes });
        for await (const chunk of chunks) {
            checkHistoryMaintenanceBudget();
            digest.update(chunk);
        }
        return digest.digest('hex');
    },
    async remove(file) {
        await rm(file, { force: true });
    },
    exited: hasExited
};

type RecoveryContext = { readonly root: string; readonly runtime: StorageRecoveryRuntime; };

function isJournalPath(file: string): boolean {
    return file !== '' && file !== '..' && !file.startsWith(`..${path.sep}`);
}

async function verifyJournalParents(context: RecoveryContext, file: string): Promise<void> {
    let directory = context.root;
    const parents = file.split(path.sep).slice(0, -1);
    for (const child of parents) {
        directory = path.join(directory, child);
        const status = await context.runtime.status(directory);
        if (status?.isDirectory() === false) {
            throw new Error('Invalid storage journal directory.');
        }
    }
}

async function recoveryPath(context: RecoveryContext, file: string): Promise<string> {
    const { root } = context;
    const target = path.resolve(root, file);
    if (!isJournalPath(file) || path.relative(root, target) !== file) {
        throw new Error('Invalid storage journal path.');
    }
    await verifyJournalParents(context, file);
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

async function removeVerifiedTemporary(context: RecoveryContext, file: string, bytes: number): Promise<boolean> {
    const target = await recoveryPath(context, file);
    const retained = await context.runtime.bytes(target) ?? 0;
    if (retained > bytes) {
        return false;
    }
    await context.runtime.remove(target);
    return true;
}

function isWriteTemporary(file: string, temporary: string): boolean {
    return temporary.startsWith(`${file}.`) && temporary.endsWith('.tmp');
}

async function discardAbandonedTemporary(context: RecoveryContext, claim: WriteClaim): Promise<boolean> {
    const { file, temporary, bytes } = claim;
    if (temporary === null) {
        return true;
    }
    if (!isWriteTemporary(file, temporary)) {
        return false;
    }
    return await removeVerifiedTemporary(context, temporary, bytes);
}

type AbandonedWrite = { readonly claim: WriteClaim; readonly journal: Journal; };

type ObservedTextPublication = {
    readonly file: string;
    readonly identity: string;
    readonly digest: string;
};

async function matchesPublishedText(
    context: RecoveryContext,
    claim: WriteClaim,
    evidence: ObservedTextPublication
): Promise<boolean> {
    const { temporary } = claim;
    if (temporary === null || !isWriteTemporary(claim.file, temporary)) {
        return false;
    }
    const staged = await recoveryPath(context, temporary);
    const { bytes, digest } = context.runtime;
    return await bytes(staged) === null && await bytes(evidence.file) === claim.bytes &&
        await digest(evidence.file, evidence.identity, claim.bytes) === evidence.digest;
}

async function resolveRecoveredPublication(
    context: RecoveryContext,
    target: string,
    write: AbandonedWrite
): Promise<RecoveredPublication> {
    const { claim, journal } = write;
    const identity = await context.runtime.identity(target);
    const outcome = identifyPublication(journal, identity);
    if (outcome !== 'inconsistent' || identity === null || journal.contentDigest === null) {
        return outcome;
    }
    const evidence = { file: target, identity, digest: journal.contentDigest };
    return await matchesPublishedText(context, claim, evidence) ? 'published' : outcome;
}

async function recoverPublication(
    context: RecoveryContext,
    ledger: StorageLedger,
    write: AbandonedWrite
): Promise<StorageLedger> {
    const { claim, journal } = write;
    const target = await recoveryPath(context, claim.file);
    const outcome = await resolveRecoveredPublication(context, target, write);
    if (outcome === 'inconsistent' || !await discardAbandonedTemporary(context, claim)) {
        return { ...ledger, sealed: true };
    }
    if (journal.mutation === 'append') {
        return settleRecoveredAppend(ledger, claim, await context.runtime.bytes(target)).ledger;
    }
    const observed = await context.runtime.observe(context.root, claim);
    return settleStorageWrite(ledger, { claim, outcome, retainedBy: journal.retainedBy }, observed).ledger;
}

async function recoverClaim(
    context: RecoveryContext,
    ledger: StorageLedger,
    key: string,
    entry: JournalClaim
): Promise<StorageLedger> {
    const { journal, temporary, run, bytes } = entry;
    if (journal === null || !context.runtime.exited(journal.writer)) {
        return ledger;
    }
    const file = key.slice('file:'.length);
    const claim: WriteClaim = { file, temporary, run, bytes, required: false, mutation: journal.mutation };
    return await recoverPublication(context, ledger, { claim, journal });
}

function releaseAbandonedRuns(ledger: StorageLedger, exited: StorageRecoveryRuntime['exited']): StorageLedger {
    const pending = new Set(
        Object.values(ledger.claims).map(function claimOwner(entry) {
            return entry.run;
        })
    );
    let current = ledger;
    for (const [ key, owner ] of Object.entries(ledger.owners)) {
        checkHistoryMaintenanceBudget();
        const run = key.slice('run:'.length);
        if (!pending.has(run) && exited(owner)) {
            current = releaseRunSpace(current, run).ledger;
        }
    }
    return current;
}

export async function reconcileStorageClaims(context: RecoveryContext, ledger: StorageLedger): Promise<StorageLedger> {
    let current = ledger;
    for (const [ key, entry ] of Object.entries(ledger.claims)) {
        checkHistoryMaintenanceBudget();
        current = await recoverClaim(context, current, key, entry);
        if (current.sealed) {
            return current;
        }
    }
    return releaseAbandonedRuns(current, context.runtime.exited);
}

type FileAccounts = ReadonlyMap<string, StorageLedger['files'][string]>;

async function verifyTrackedFile(context: RecoveryContext, target: string, expected: FileAccounts): Promise<void> {
    const relative = path.relative(context.root, target);
    const key = `file:${relative}`;
    const tracked = expected.get(key);
    const actual = await context.runtime.bytes(target);
    if (actual === null || tracked?.bytes !== actual) {
        throw new Error(`Project store accounting differs from stored evidence: ${relative}`);
    }
}

async function verifyDirectory(context: RecoveryContext, directory: string, expected: FileAccounts): Promise<number> {
    const entries = await context.runtime.names(directory);
    let tracked = 0;
    for (const entry of entries) {
        const target = path.join(directory, entry.name);
        if (directory !== context.root || !storageCoordinationEntries.has(entry.name)) {
            if (entry.isDirectory()) {
                tracked += await verifyDirectory(context, target, expected);
            } else {
                await verifyTrackedFile(context, target, expected);
                tracked += 1;
            }
        }
    }
    return tracked;
}

export async function assertStorageInventory(context: RecoveryContext, ledger: StorageLedger): Promise<void> {
    const expected = new Map(Object.entries(ledger.files));
    const observed = await verifyDirectory(context, context.root, expected);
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

async function readLegacyOwner(context: RecoveryContext, id: string): Promise<EvidenceWriter | null> {
    const file = await recoveryPath(context, path.join('active-runs', `${id}.json`));
    if (await context.runtime.bytes(file) === null) {
        return null;
    }
    const content = await context.runtime.read(file);
    return legacyOwnerSchema.parse(JSON.parse(content));
}

function isRecoverableLegacyRun(ledger: StorageLedger, key: string, id: string): boolean {
    return /^[A-Za-z0-9_-]+$/u.test(id) && ledger.owners[key] === undefined &&
        Object.values(ledger.claims).every(function unrelatedClaim(claim) {
            return claim.run !== id;
        });
}

async function recoverLegacyRun(context: RecoveryContext, ledger: StorageLedger, key: string): Promise<StorageLedger> {
    const id = key.slice('run:'.length);
    if (!isRecoverableLegacyRun(ledger, key, id)) {
        return ledger;
    }
    const owner = await readLegacyOwner(context, id);
    return owner !== null && context.runtime.exited(owner) ? releaseRunSpace(ledger, id).ledger : ledger;
}

export async function reconcileLegacyReservations(
    context: RecoveryContext,
    ledger: StorageLedger
): Promise<StorageLedger> {
    if (ledger.sealed || ledger.retention !== null) {
        return ledger;
    }
    const keys = new Set([ ...Object.keys(ledger.completion), ...Object.keys(ledger.captures) ]);
    let current = ledger;
    for (const key of keys) {
        current = await recoverLegacyRun(context, current, key);
    }
    return current;
}
