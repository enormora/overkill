import path from 'node:path';
import type { HistoryPolicy } from '../config/history-policy.ts';
import { compactRunRecord } from './compact-run-record.ts';
import {
    checkHistoryMaintenanceBudget,
    historyMaintenanceDeadline,
    HistoryMaintenanceDeferredError,
    withinHistoryMaintenanceBudget
} from './history-maintenance-budget.ts';
import { currentReplay } from './replay-context.ts';
import {
    claimStorageWrite,
    journalStorageClaim,
    StorageBudgetError,
    type LedgerChange,
    type StorageLedger,
    type WriteClaim
} from './storage-ledger.ts';
import { withStorageLedger, type LedgerOperation } from './storage-ledger-store.ts';
import {
    executeStorageWrite,
    nodeStoragePublication,
    prepareWriteClaim,
    verifyEvidenceParents,
    type StoragePublicationRuntime,
    type StorageRootRuntime,
    type StorageWrite
} from './storage-publication.ts';
import { currentEvidenceWriter, nodeStorageRecovery, reconcileStorageClaims } from './storage-recovery.ts';
import type {
    lockUnreferencedCorpusEntry,
    readReclamationCandidates,
    ReclamationCandidate
} from './storage-retention.ts';

export type PressureRuntime = StoragePublicationRuntime & Pick<StorageRootRuntime, 'inspectPath'> & {
    readonly transact: typeof withStorageLedger;
    readonly recovery: typeof nodeStorageRecovery;
    readonly lockCorpus: typeof lockUnreferencedCorpusEntry;
    readonly loadCandidates: () => Promise<typeof readReclamationCandidates>;
    readonly clock: () => number;
};

export const nodeStoragePressure: PressureRuntime = {
    ...nodeStoragePublication,
    transact: withStorageLedger,
    recovery: nodeStorageRecovery,
    async lockCorpus(root, file, read) {
        const { lockUnreferencedCorpusEntry } = await import('./storage-retention.ts');
        return await lockUnreferencedCorpusEntry(root, file, read);
    },
    async loadCandidates() {
        const { readReclamationCandidates: readCandidates } = await import('./storage-retention.ts');
        return readCandidates;
    },
    clock: performance.now.bind(performance)
};
type PressureContext = { readonly root: string; readonly policy: HistoryPolicy; readonly runtime: PressureRuntime; };

const pressureBudgetMilliseconds = 100;

type AdmissionOutcome<Value> =
    { readonly kind: 'admitted'; readonly result: Value; } |
    { readonly kind: 'blocked'; readonly error: unknown; };

async function applyAdmission<Value>(
    ledger: StorageLedger,
    operation: LedgerOperation<Value>
): Promise<LedgerChange<AdmissionOutcome<Value>>> {
    if (ledger.sealed) {
        const error = new Error('Project store accounting could not reconcile an abandoned write.');
        return { ledger, value: { kind: 'blocked', error } };
    }
    try {
        const result = await operation(ledger);
        return { ledger: result.ledger, value: { kind: 'admitted', result: result.value } };
    } catch (error: unknown) {
        return { ledger, value: { kind: 'blocked', error } };
    }
}

async function admitAfterRecovery<Value>(
    context: PressureContext,
    operation: LedgerOperation<Value>
): Promise<AdmissionOutcome<Value>> {
    const { root, policy, runtime } = context;
    return await runtime.transact(root, policy, async function recoverAndAdmit(ledger) {
        return await applyAdmission(
            await reconcileStorageClaims({ root, runtime: runtime.recovery }, ledger),
            operation
        );
    });
}

export function replaySource(): string | null {
    const replay = currentReplay();
    return replay?.kind === 'record' ? replay.record.id : replay?.sourceRunId ?? null;
}

type ReclaimWrite = { readonly claim: WriteClaim; readonly write: StorageWrite; };

async function serializeCompactReplacement(
    target: string,
    maximumBytes: number,
    read: PressureRuntime['read']
): Promise<string | null> {
    const content = await read(target);
    if (content === null) {
        throw new Error(`Completed evidence disappeared: ${target}`);
    }
    const compact = compactRunRecord(JSON.parse(content));
    const replacement = JSON.stringify({ ...compact, detailAvailability: 'pruned' });
    return Buffer.byteLength(replacement) <= maximumBytes ? replacement : null;
}

function reclaimedArtifact(target: string): StorageWrite {
    return { target, mutation: 'remove', content: '', shared: true, required: false };
}

async function prepareReclaimWrite(
    context: PressureContext,
    ledger: StorageLedger,
    candidate: ReclamationCandidate
): Promise<StorageWrite | null> {
    const { file } = candidate;
    const previous = ledger.files[`file:${file}`];
    if (previous === undefined || ledger.claims[`file:${file}`] !== undefined) {
        return null;
    }
    await verifyEvidenceParents(context.root, file, context.runtime);
    const target = path.join(context.root, file);
    if (candidate.kind !== 'record') {
        return reclaimedArtifact(target);
    }
    const content = await serializeCompactReplacement(
        target,
        Math.min(previous.bytes - 1, ledger.maxStoreBytes - ledger.bytes),
        context.runtime.read
    );
    return content === null ? null : { ...reclaimedArtifact(target), mutation: 'replace', content };
}

async function reserveReclamation(
    runtime: PressureRuntime,
    ledger: StorageLedger,
    write: StorageWrite,
    candidate: ReclamationCandidate
): Promise<LedgerChange<ReclaimWrite | null>> {
    const claim = prepareWriteClaim(candidate.file, null, write);
    const admitted = claimStorageWrite(ledger, claim, await runtime.inspectBytes(write.target));
    if (!admitted.value) {
        return { ledger: admitted.ledger, value: null };
    }
    const journal = {
        writer: currentEvidenceWriter(),
        retainedBy: null,
        previous: await runtime.inspectIdentity(write.target),
        prunedFor: candidate.owner
    };
    return {
        ledger: journalStorageClaim(admitted.ledger, claim, journal),
        value: { claim, write }
    };
}

async function canReclaimCandidate(
    context: PressureContext,
    candidate: ReclamationCandidate,
    leases: AsyncDisposableStack
): Promise<boolean> {
    if (candidate.kind !== 'corpus') {
        return true;
    }
    const release = await context.runtime.lockCorpus(context.root, candidate.file, context.runtime.read);
    if (release === null) {
        return false;
    }
    leases.defer(release);
    return true;
}

async function claimReclamation(
    context: PressureContext,
    ledger: StorageLedger,
    leases: AsyncDisposableStack,
    readCandidates: typeof readReclamationCandidates
): Promise<LedgerChange<ReclaimWrite | null>> {
    const { root, runtime } = context;
    const candidates = readCandidates(root, ledger, replaySource(), runtime.read);
    for await (const candidate of candidates) {
        checkHistoryMaintenanceBudget();
        const write = await prepareReclaimWrite(context, ledger, candidate);
        if (write !== null && await canReclaimCandidate(context, candidate, leases)) {
            return await reserveReclamation(runtime, ledger, write, candidate);
        }
    }
    return { ledger, value: null };
}

export async function reclaimCompletedEvidence(context: PressureContext): Promise<boolean> {
    await using leases = new AsyncDisposableStack();
    const { root, policy, runtime } = context;
    const readCandidates = await runtime.loadCandidates();
    const pending = await runtime.transact(root, policy, async function reserveCandidate(ledger) {
        return await claimReclamation(context, ledger, leases, readCandidates);
    });
    if (pending === null) {
        return false;
    }
    await executeStorageWrite(context, pending.claim, pending.write);
    return true;
}

function canReclaim(error: unknown): error is StorageBudgetError {
    return error instanceof StorageBudgetError && error.reclamationCanHelp();
}

async function reclaimUntilAdmitted<Value>(
    context: PressureContext,
    operation: LedgerOperation<Value>,
    originalError: StorageBudgetError
): Promise<Value> {
    while (await reclaimCompletedEvidence(context)) {
        const outcome = await admitAfterRecovery(context, operation);
        if (outcome.kind === 'admitted') {
            return outcome.result;
        }
        if (!canReclaim(outcome.error)) {
            throw outcome.error;
        }
    }
    throw originalError;
}

export async function admitStorage<Value>(context: PressureContext, operation: LedgerOperation<Value>): Promise<Value> {
    const outcome = await admitAfterRecovery(context, operation);
    if (outcome.kind === 'admitted') {
        return outcome.result;
    }
    const { error } = outcome;
    if (Number.isFinite(historyMaintenanceDeadline()) || !canReclaim(error)) {
        throw error;
    }
    try {
        return await withinHistoryMaintenanceBudget(
            pressureBudgetMilliseconds,
            async function reclaimSpace() {
                return await reclaimUntilAdmitted(context, operation, error);
            },
            context.runtime.clock
        );
    } catch (reclaimError: unknown) {
        throw reclaimError instanceof HistoryMaintenanceDeferredError ? error : reclaimError;
    }
}
