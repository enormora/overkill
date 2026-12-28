import path from 'node:path';
import { z } from 'zod';
import type { ReadonlyDeep } from 'type-fest';
import { defaultHistoryPolicy, historyPolicySchema, type HistoryPolicy } from '../config/history-policy.ts';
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
const writerSchema = z.strictObject({ host: z.string(), pid: z.number().int().positive() });
const mutationSchema = z.enum([ 'append', 'create', 'remove', 'replace' ]);
const journalSchema = z.strictObject({
    writer: writerSchema,
    mutation: mutationSchema,
    retainedBy: z.string().nullable(),
    staged: z.string().nullable(),
    contentDigest: z.hash('sha256').nullable().default(null),
    previous: z.string().nullable().default(null),
    prunedFor: z.string().nullable().default(null)
});
const claimSchema = ownershipSchema.extend({
    temporary: z.string().nullable(),
    credit: bytesSchema,
    journal: journalSchema.nullable().default(null)
});
export type EvidenceWriter = Readonly<z.output<typeof writerSchema>>;
const completedSchema = z.strictObject({
    id: z.string().regex(/^[A-Za-z0-9_-]+$/u),
    startedAt: z.iso.datetime({ offset: true })
});
const retentionSchema = z.object(
    historyPolicySchema
        .unwrap()
        .pick({
            detailedRunLimit: true,
            successfulArtifactRunLimit: true,
            failingArtifactRetentionDays: true,
            observationsPerIdentity: true,
            runSummaryLimit: true,
            runSummaryRetentionDays: true,
            staleIdentityRetentionDays: true,
            staleLockMilliseconds: true
        })
        .shape
);
const retentionPolicyNames = retentionSchema.keyof().options;
export type RunBudget = 'exempt' | 'policy';
const ownerSchema = writerSchema.extend({
    pins: z.array(z.string()).default([]),
    runBudget: z.literal('exempt').optional()
});
const ledgerSchema = z.strictObject({
    retention: retentionSchema.nullable().default(null),
    maintenance: writerSchema.nullable().default(null),
    version: z.literal(1).default(1),
    pruned: z.record(z.string(), z.string()).default({}),
    completed: z.record(z.string(), completedSchema).default({}),
    owners: z.record(z.string(), ownerSchema).default({}),
    maxRunBytes: bytesSchema.nullable(),
    maxStoreBytes: bytesSchema.nullable(),
    bytes: bytesSchema,
    sealed: z.boolean(),
    runs: z.record(z.string(), bytesSchema),
    files: z.record(z.string(), ownershipSchema),
    claims: z.record(z.string(), claimSchema),
    completion: z.record(z.string(), bytesSchema),
    captures: z.record(z.string(), bytesSchema)
});
export type StorageLedger = ReadonlyDeep<z.output<typeof ledgerSchema>>;
type Ownership = Readonly<z.output<typeof ownershipSchema>>;
type ByteLimits = Partial<HistoryPolicy> & Pick<HistoryPolicy, 'maxRunBytes' | 'maxStoreBytes'>;

export type LedgerChange<Value> = { readonly ledger: StorageLedger; readonly value: Value; };
export const storageCoordinationEntries: ReadonlySet<string> = new Set([
    admissionDirectory,
    'history.lock',
    'project-namespace.json',
    'project-id',
    'checkouts'
]);

type StorageBudgetFailure = {
    readonly limit: 'run' | 'store';
    readonly bytes: number;
    readonly canReclaim: boolean;
};

export class StorageBudgetError extends Error {
    private readonly reclaimable: boolean;

    public constructor(options: ErrorOptions & StorageBudgetFailure) {
        const { limit, bytes, canReclaim } = options;
        super(`Storage budget exceeded for ${limit}: cannot reserve ${bytes} bytes.`, options);
        this.name = 'StorageBudgetError';
        Object.assign(this, { limit });
        this.reclaimable = canReclaim;
    }

    public reclamationCanHelp(): boolean {
        return this.reclaimable;
    }
}

export function retentionPolicy(policy: ByteLimits): z.output<typeof retentionSchema> {
    return retentionSchema.parse({ ...defaultHistoryPolicy, ...policy });
}

export function createStorageLedger(policy: ByteLimits): StorageLedger {
    return {
        version: 1,
        retention: retentionPolicy(policy),
        maintenance: null,
        completed: {},
        pruned: {},
        owners: {},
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

type EvidenceFileStatus = {
    readonly dev: bigint | number;
    readonly ino: bigint | number;
    readonly size: bigint | number;
};

export function describeFileIdentity(status: Pick<EvidenceFileStatus, 'dev' | 'ino'>): string {
    return `${status.dev}:${status.ino}`;
}

export async function inspectRegularEvidenceFile(file: string): Promise<EvidenceFileStatus | null> {
    const status = await inspectStorePath(file);
    if (status !== null && !status.isFile()) {
        throw new Error(`Invalid stored evidence file: ${file}`);
    }
    return status;
}

export async function inspectFileBytes(file: string): Promise<number | null> {
    const status = await inspectRegularEvidenceFile(file);
    return status === null ? null : bytesSchema.parse(Number(status.size));
}

type EvidenceFile =
    { readonly bytes: null; readonly identity: null; } |
    { readonly bytes: number; readonly identity: string; };

const missingEvidenceFile: EvidenceFile = { bytes: null, identity: null };

export async function inspectEvidenceFile(file: string): Promise<EvidenceFile> {
    const status = await inspectRegularEvidenceFile(file);
    return status === null ? missingEvidenceFile : {
        bytes: bytesSchema.parse(Number(status.size)),
        identity: describeFileIdentity(status)
    };
}

type LedgerSource =
    { readonly kind: 'new'; readonly entries: readonly string[]; } |
    { readonly kind: 'stored'; readonly content: string; };

function matchesRetentionPolicy(retained: StorageLedger['retention'], policy: ByteLimits): boolean {
    if (retained === null) {
        return false;
    }
    return retentionPolicyNames.every(function agrees(name) {
        return retained[name] === (policy[name] ?? defaultHistoryPolicy[name]);
    });
}

export function assertCompatiblePolicy(ledger: StorageLedger, policy: ByteLimits): void {
    if (ledger.sealed) {
        throw new Error('Project store accounting is sealed because stored evidence differs from the ledger.');
    }
    if (ledger.maxRunBytes !== policy.maxRunBytes || ledger.maxStoreBytes !== policy.maxStoreBytes) {
        throw new Error('Project store byte limits differ from the requested policy. Run overkill history prune.');
    }
    if (!matchesRetentionPolicy(ledger.retention, policy)) {
        throw new Error(
            'Project store retention policy differs from the requested policy. Run overkill history prune.'
        );
    }
}

export function decodeStorageLedger(policy: ByteLimits, source: LedgerSource): StorageLedger {
    if (source.kind === 'new') {
        if (
            source.entries.some(function (entry) {
                return !storageCoordinationEntries.has(entry);
            })
        ) {
            throw new Error('Project store has evidence without storage accounting. Select a fresh runtimeStateDir.');
        }
        return createStorageLedger(policy);
    }
    return ledgerSchema.parse(JSON.parse(source.content));
}

export function openStorageLedger(policy: ByteLimits, source: LedgerSource): StorageLedger {
    const ledger = decodeStorageLedger(policy, source);
    assertCompatiblePolicy(ledger, policy);
    return ledger;
}

function removeEntry<Value>(
    entries: Readonly<Record<string, Value>>,
    key: string
): Readonly<Record<string, Value>> {
    if (!Object.hasOwn(entries, key)) {
        return entries;
    }
    const { [key]: _removed, ...remaining } = entries;
    return remaining;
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

type ByteCeiling = HistoryPolicy['maxStoreBytes'];

export function remainingBytes(ceiling: ByteCeiling, used: number): number {
    return ceiling === null ? Number.POSITIVE_INFINITY : Math.max(0, ceiling - used);
}

export function excessBytes(ceiling: ByteCeiling, used: number): number {
    return ceiling === null ? 0 : Math.max(0, used - ceiling);
}

function runCeiling(ledger: StorageLedger, run: string): ByteCeiling {
    return ledger.owners[`run:${run}`]?.runBudget === 'exempt' ? null : ledger.maxRunBytes;
}

type Reservation = { readonly run: string | null; readonly bytes: number; readonly credit: number; };

function reserveBytes(ledger: StorageLedger, reservation: Reservation): StorageLedger {
    const { run, bytes, credit } = reservation;
    const additional = bytes - credit;
    if (run !== null && additional > remainingBytes(runCeiling(ledger, run), ledger.runs[`run:${run}`] ?? 0)) {
        throw new StorageBudgetError({ limit: 'run', bytes, canReclaim: false });
    }
    if (additional > remainingBytes(ledger.maxStoreBytes, ledger.bytes)) {
        const canReclaim = additional <= remainingBytes(ledger.maxStoreBytes, 0);
        throw new StorageBudgetError({ limit: 'store', bytes, canReclaim });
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
    const released = adjustCaptureSpace(completion, run, -(completion.captures[`run:${run}`] ?? 0));
    return { ...released, ledger: { ...released.ledger, owners: removeEntry(ledger.owners, `run:${run}`) } };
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
        claims: { ...ledger.claims, [`file:${file}`]: { temporary, run, bytes, credit, journal: null } },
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
    validateWriteClaim(ledger, claim);
    if (actual !== (ledger.files[`file:${claim.file}`]?.bytes ?? null)) {
        return sealLedger(ledger);
    }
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

function readPendingClaim(ledger: StorageLedger, file: string): StorageLedger['claims'][string] {
    return ledger.claims[`file:${file}`] ?? claimSchema.parse(undefined);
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
    const { credit } = readPendingClaim(ledger, file);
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

function forgetPrunedRun(ledger: StorageLedger, file: string): StorageLedger['pruned'] {
    if (path.dirname(file) !== 'runs' || !file.endsWith('.json')) {
        return ledger.pruned;
    }
    const run = path.basename(file, '.json');
    return Object.fromEntries(
        Object.entries(ledger.pruned).filter(function belongsToOtherRun([ , id ]) {
            return id !== run;
        })
    );
}

function prunedOwner(ledger: StorageLedger, key: string): string | null {
    return ledger.claims[key]?.journal?.prunedFor ?? null;
}

function retainedPruning(ledger: StorageLedger, key: string, publication: Publication): StorageLedger['pruned'] {
    if (publication.outcome === 'published') {
        return removeEntry(ledger.pruned, key);
    }
    if (publication.outcome !== 'removed') {
        return ledger.pruned;
    }
    const owner = prunedOwner(ledger, key);
    return owner === null ? forgetPrunedRun(ledger, publication.claim.file) : { ...ledger.pruned, [key]: owner };
}

export const historyIndexFile = path.join('history', 'index.json');

export function reconcileHistoryIndex(ledger: StorageLedger, actualBytes: number | null): StorageLedger {
    const key = `file:${historyIndexFile}`;
    const { bytes, run } = ledger.files[key] ?? { bytes: 0, run: null };
    const delta = (actualBytes ?? 0) - bytes;
    return {
        ...ledger,
        bytes: bytesSchema.parse(ledger.bytes + delta),
        runs: adjustAccount(ledger.runs, run, delta),
        files: actualBytes === null
            ? removeEntry(ledger.files, key)
            : { ...ledger.files, [key]: { bytes: actualBytes, run } }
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
    return {
        ledger: {
            ...updated,
            pruned: retainedPruning(updated, key, publication),
            claims: removeEntry(updated.claims, key)
        },
        value: true
    };
}

type StorageJournalOwner = Readonly<
    Pick<z.output<typeof journalSchema>, 'contentDigest' | 'previous' | 'prunedFor' | 'retainedBy' | 'writer'>
>;

export function journalStorageClaim(
    ledger: StorageLedger,
    claim: WriteClaim,
    ownership: StorageJournalOwner
): StorageLedger {
    const key = `file:${claim.file}`;
    const entry = readPendingClaim(ledger, claim.file);
    const journal = { ...ownership, mutation: claim.mutation, staged: null };
    return { ...ledger, claims: { ...ledger.claims, [key]: { ...entry, journal } } };
}

export function recordStagedFile(ledger: StorageLedger, file: string, staged: string): LedgerChange<void> {
    const key = `file:${file}`;
    const claim = readPendingClaim(ledger, file);
    const journal = claim.journal ?? journalSchema.parse(null);
    return {
        ledger: { ...ledger, claims: { ...ledger.claims, [key]: { ...claim, journal: { ...journal, staged } } } },
        value: undefined
    };
}

export function settleRecoveredAppend(
    ledger: StorageLedger,
    claim: WriteClaim,
    actual: number | null
): LedgerChange<boolean> {
    const key = `file:${claim.file}`;
    const previous = ledger.files[key];
    if (actual === null || previous === undefined || actual < previous.bytes || actual > previous.bytes + claim.bytes) {
        return sealLedger(ledger);
    }
    const unused = previous.bytes + claim.bytes - actual;
    return {
        ledger: {
            ...ledger,
            bytes: ledger.bytes - unused,
            runs: adjustAccount(ledger.runs, claim.run, -unused),
            files: { ...ledger.files, [key]: { ...previous, bytes: actual } },
            claims: removeEntry(ledger.claims, key)
        },
        value: true
    };
}

export function registerCompletedEvidence(
    ledger: StorageLedger,
    completed: Readonly<z.output<typeof completedSchema>>
): LedgerChange<void> {
    return {
        ledger: { ...ledger, completed: { ...ledger.completed, [`run:${completed.id}`]: completed } },
        value: undefined
    };
}
