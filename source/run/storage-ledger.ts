import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { HistoryPolicy } from '../config/history-policy.ts';
import { createNodeFileStore } from '../file-store.ts';
import { acquireHistoryLock } from './history-lock-acquisition.ts';
import { finishStartedHistoryWrite } from './history-maintenance-budget.ts';
import { inspectStorePath } from './project-store-location.ts';

export const admissionDirectory = 'storage-admission';
export type StorageMutation = 'append' | 'create' | 'remove' | 'replace';
export type WriteClaim = {
    readonly file: string;
    readonly temporary: string | null;
    readonly run: string | null;
    readonly bytes: number;
    readonly required: boolean;
    readonly mutation: StorageMutation;
};
const bytesSchema = z.number().int().nonnegative();
const ownershipSchema = z.object({ bytes: bytesSchema, run: z.string().nullable() });
const claimSchema = ownershipSchema.extend({ temporary: z.string().nullable(), credit: bytesSchema });
const ledgerSchema = z.strictObject({
    maxRunBytes: bytesSchema,
    maxStoreBytes: bytesSchema,
    bytes: bytesSchema,
    sealed: z.boolean(),
    runs: z.record(z.string(), bytesSchema),
    files: z.record(z.string(), ownershipSchema),
    claims: z.record(z.string(), claimSchema),
    completion: z.record(z.string(), bytesSchema),
    captures: z.record(z.string(), bytesSchema)
});
type StorageLedger = Readonly<z.output<typeof ledgerSchema>>;
type Ownership = Readonly<z.output<typeof ownershipSchema>>;
type LedgerChange<Value> = { readonly ledger: StorageLedger; readonly value: Value; };
const coordinationEntries = new Set([
    admissionDirectory,
    'history.lock',
    'project-namespace.json',
    'project-id',
    'checkouts'
]);

type StorageBudgetFailure = { readonly limit: 'run' | 'store'; readonly bytes: number; };

class StorageBudgetError extends Error {
    public constructor(options: ErrorOptions & StorageBudgetFailure) {
        const { limit, bytes } = options;
        super(`Storage budget exceeded for ${limit}: cannot reserve ${bytes} bytes.`, options);
        this.name = 'StorageBudgetError';
        Object.assign(this, { limit });
    }
}

export function createStorageLedger(policy: Pick<HistoryPolicy, 'maxRunBytes' | 'maxStoreBytes'>): StorageLedger {
    return {
        maxRunBytes: policy.maxRunBytes,
        maxStoreBytes: policy.maxStoreBytes,
        bytes: 0,
        sealed: false,
        runs: {},
        files: {},
        claims: {},
        completion: {},
        captures: {}
    };
}

export async function inspectFileBytes(file: string): Promise<number | null> {
    const status = await inspectStorePath(file);
    if (status === null) {
        return null;
    }
    if (!status.isFile()) {
        throw new Error(`Invalid stored evidence file: ${file}`);
    }
    return bytesSchema.parse(Number(status.size));
}

type LedgerSource =
    { readonly kind: 'new'; readonly entries: readonly string[]; } |
    { readonly kind: 'stored'; readonly content: string; };

export function openStorageLedger(
    policy: Pick<HistoryPolicy, 'maxRunBytes' | 'maxStoreBytes'>,
    source: LedgerSource
): StorageLedger {
    if (source.kind === 'new') {
        if (
            source.entries.some(function containsEvidence(entry) {
                return !coordinationEntries.has(entry);
            })
        ) {
            throw new Error('Project store has evidence without storage accounting. Select a fresh runtimeStateDir.');
        }
        return createStorageLedger(policy);
    }
    const ledger = ledgerSchema.parse(JSON.parse(source.content));
    if (ledger.sealed) {
        throw new Error('Project store accounting is sealed because stored evidence differs from the ledger.');
    }
    if (ledger.maxRunBytes !== policy.maxRunBytes || ledger.maxStoreBytes !== policy.maxStoreBytes) {
        throw new Error('Project store byte limits differ from the requested policy.');
    }
    return ledger;
}

async function readLedger(root: string, file: string, policy: HistoryPolicy): Promise<StorageLedger> {
    const files = createNodeFileStore();
    await inspectFileBytes(file);
    const content = await files.read(file);
    return openStorageLedger(
        policy,
        content === null
            ? { kind: 'new', entries: await readdir(root) }
            : { kind: 'stored', content }
    );
}

async function publishLedgerChange<Value>(
    root: string,
    policy: HistoryPolicy,
    getCompromisedError: () => Error | null,
    operation: LedgerOperation<Value>
): Promise<Value> {
    const file = path.join(root, admissionDirectory, 'ledger.json');
    const current = await readLedger(root, file, policy);
    const change = await operation(current);
    const error = getCompromisedError();
    if (error !== null) {
        throw error;
    }
    await createNodeFileStore().write(file, JSON.stringify(change.ledger));
    return change.value;
}

type LedgerOperation<Value> = (ledger: StorageLedger) => LedgerChange<Value> | Promise<LedgerChange<Value>>;

export async function withStorageLedger<Value>(
    root: string,
    policy: HistoryPolicy,
    operation: LedgerOperation<Value>
): Promise<Value> {
    let compromised: Error | null = null;
    const release = await acquireHistoryLock(
        path.join(root, admissionDirectory),
        policy,
        function loseLedgerLock(error) {
            compromised = error;
        }
    );
    try {
        return await publishLedgerChange(root, policy, function readCompromisedError() {
            return compromised;
        }, operation);
    } finally {
        await release();
    }
}

function removeEntry<Value>(entries: Readonly<Record<string, Value>>, key: string): Record<string, Value> {
    const remaining = new Map(Object.entries(entries));
    remaining.delete(key);
    return Object.fromEntries(remaining);
}

function adjustAccount(
    entries: Readonly<Record<string, number>>,
    run: string | null,
    delta: number
): StorageLedger['runs'] {
    if (run === null || delta === 0) {
        return entries;
    }
    const key = `run:${run}`;
    const next = bytesSchema.parse((entries[key] ?? 0) + delta);
    return next === 0 ? removeEntry(entries, key) : { ...entries, [key]: next };
}

type Reservation = { readonly run: string | null; readonly bytes: number; readonly credit: number; };

function reserveBytes(ledger: StorageLedger, reservation: Reservation): StorageLedger {
    const { run, bytes, credit } = reservation;
    const additional = bytes - credit;
    if (additional > ledger.maxStoreBytes - ledger.bytes) {
        throw new StorageBudgetError({ limit: 'store', bytes });
    }
    if (run !== null && additional > ledger.maxRunBytes - (ledger.runs[`run:${run}`] ?? 0)) {
        throw new StorageBudgetError({ limit: 'run', bytes });
    }
    return {
        ...ledger,
        bytes: bytesSchema.parse(ledger.bytes + additional),
        runs: adjustAccount(ledger.runs, run, additional)
    };
}

export function assignCompletionSpace(ledger: StorageLedger, run: string, bytes: number): LedgerChange<void> {
    const key = `run:${run}`;
    const delta = bytes - (ledger.completion[key] ?? 0);
    const reserved = reserveBytes(ledger, { run, bytes: delta, credit: 0 });
    return { ledger: { ...reserved, completion: adjustAccount(ledger.completion, run, delta) }, value: undefined };
}

export function adjustCaptureSpace(ledger: StorageLedger, run: string, delta: number): LedgerChange<void> {
    const captures = adjustAccount(ledger.captures, run, delta);
    const reserved = reserveBytes(ledger, { run, bytes: delta, credit: 0 });
    return { ledger: { ...reserved, captures }, value: undefined };
}

export function releaseRunSpace(ledger: StorageLedger, run: string): LedgerChange<void> {
    const completion = assignCompletionSpace(ledger, run, 0).ledger;
    return adjustCaptureSpace(completion, run, -(completion.captures[`run:${run}`] ?? 0));
}

function assertWriterCanUsePath(claim: WriteClaim, previous: Ownership | undefined): void {
    const { file, mutation, run } = claim;
    if (mutation === 'create' && previous !== undefined) {
        throw Object.assign(new Error(`Evidence file already exists: ${file}.`), { code: 'EEXIST' });
    }
    if (mutation === 'append' && previous?.run !== run) {
        throw new Error(`Capture is unavailable to this writer: ${file}`);
    }
}

function validateWriteClaim(ledger: StorageLedger, claim: WriteClaim): void {
    const { file } = claim;
    const key = `file:${file}`;
    if (Object.hasOwn(ledger.claims, key)) {
        throw new Error(`Storage write already pending for ${file}.`);
    }
    assertWriterCanUsePath(claim, ledger.files[key]);
}

function reserveWriteClaim(ledger: StorageLedger, claim: WriteClaim): StorageLedger {
    const { file, temporary, run, bytes, required } = claim;
    const credit = run === null || !required ? 0 : Math.min(ledger.completion[`run:${run}`] ?? 0, bytes);
    return {
        ...reserveBytes(ledger, { run, bytes, credit }),
        claims: { ...ledger.claims, [`file:${file}`]: { temporary, run, bytes, credit } },
        completion: adjustAccount(ledger.completion, run, -credit)
    };
}

function sealLedger(ledger: StorageLedger): LedgerChange<boolean> {
    return { ledger: { ...ledger, sealed: true }, value: false };
}

export function claimStorageWrite(
    ledger: StorageLedger,
    claim: WriteClaim,
    actual: number | null
): LedgerChange<boolean> {
    if (actual !== (ledger.files[`file:${claim.file}`]?.bytes ?? null)) {
        return sealLedger(ledger);
    }
    validateWriteClaim(ledger, claim);
    return { ledger: reserveWriteClaim(ledger, claim), value: true };
}

type WriteSettlement = 'appended' | 'published' | 'removed' | 'unchanged';
type Publication = {
    readonly claim: WriteClaim;
    readonly outcome: WriteSettlement;
    readonly retainedBy: string | null;
};

function expectPublicationBytes(publication: Publication, priorBytes: number | null): number | null {
    const { claim, outcome } = publication;
    return {
        published: claim.bytes,
        appended: (priorBytes ?? 0) + claim.bytes,
        removed: null,
        unchanged: priorBytes
    }[outcome];
}

type ObservedPublication = { readonly actual: number | null; readonly temporary: number | null; };

export async function observePublication(root: string, claim: WriteClaim): Promise<ObservedPublication> {
    const actual = await inspectFileBytes(path.join(root, claim.file));
    const temporary = claim.temporary === null ? null : await inspectFileBytes(path.join(root, claim.temporary));
    return { actual, temporary };
}

function recordPublishedFile(
    ledger: StorageLedger,
    publication: Publication,
    previous: Ownership | undefined
): StorageLedger {
    const { claim: { file, bytes, run }, outcome, retainedBy } = publication;
    const key = `file:${file}`;
    if (outcome === 'published') {
        return {
            ...ledger,
            files: { ...ledger.files, [key]: { bytes, run: retainedBy } },
            runs: adjustAccount(adjustAccount(ledger.runs, run, -bytes), retainedBy, bytes)
        };
    }
    if (outcome === 'appended') {
        return { ...ledger, files: { ...ledger.files, [key]: { bytes: (previous?.bytes ?? 0) + bytes, run } } };
    }
    return outcome === 'removed' ? { ...ledger, files: removeEntry(ledger.files, key) } : ledger;
}

function releasedEvidenceBytes(outcome: WriteSettlement, previous: Ownership | undefined): number {
    return outcome === 'removed' || outcome === 'published' ? previous?.bytes ?? 0 : 0;
}

type SettlementAmounts = { readonly released: number; readonly unused: number; readonly restored: number; };

function settlementAmounts(
    ledger: StorageLedger,
    publication: Publication,
    previous: Ownership | undefined
): SettlementAmounts {
    const { claim: { file, bytes }, outcome } = publication;
    const released = releasedEvidenceBytes(outcome, previous);
    const unused = outcome === 'published' || outcome === 'appended' ? 0 : bytes;
    const { credit } = claimSchema.parse(ledger.claims[`file:${file}`]);
    return { released, unused, restored: outcome === 'unchanged' ? credit : Math.min(credit, released) };
}

function settleCharges(
    ledger: StorageLedger,
    publication: Publication,
    previous: Ownership | undefined
): StorageLedger {
    const { claim: { run } } = publication;
    const { released, unused, restored } = settlementAmounts(ledger, publication, previous);
    const runs = adjustAccount(ledger.runs, run, restored - unused);
    return {
        ...ledger,
        bytes: bytesSchema.parse(ledger.bytes - released - unused + restored),
        runs: adjustAccount(runs, previous?.run ?? null, -released),
        completion: adjustAccount(ledger.completion, run, restored)
    };
}

export function settleStorageWrite(
    ledger: StorageLedger,
    publication: Publication,
    observed: ObservedPublication
): LedgerChange<boolean> {
    const key = `file:${publication.claim.file}`;
    const previous = ledger.files[key];
    if (
        observed.actual !== expectPublicationBytes(publication, previous?.bytes ?? null) ||
        observed.temporary !== null
    ) {
        return sealLedger(ledger);
    }
    const updated = recordPublishedFile(settleCharges(ledger, publication, previous), publication, previous);
    return { ledger: { ...updated, claims: removeEntry(updated.claims, key) }, value: true };
}

export async function finishStorageLedger<Value>(
    root: string,
    policy: HistoryPolicy,
    operation: LedgerOperation<Value>
): Promise<Value> {
    return await finishStartedHistoryWrite(async function settle() {
        return await withStorageLedger(root, policy, operation);
    });
}
