import path from 'node:path';
import type { HistoryPolicy } from '../config/history-policy.ts';
import { compactRunRecord } from './compact-run-record.ts';
import { checkHistoryMaintenanceBudget } from './history-maintenance-budget.ts';
import { replaySource } from './replay-context.ts';
import { currentEvidenceWriter } from './storage-identity.ts';
import {
    claimStorageWrite,
    journalStorageClaim,
    remainingBytes,
    type LedgerChange,
    type StorageLedger
} from './storage-ledger.ts';
import {
    executeStorageWrite,
    prepareStorageWrite,
    verifyEvidenceParents,
    type StoragePublicationRuntime,
    type StorageRootRuntime,
    type PreparedStorageWrite,
    type StorageWrite
} from './storage-publication.ts';
import type { withStorageLedger } from './storage-ledger-store.ts';
import type {
    lockUnreferencedCorpusEntry,
    readReclamationCandidates,
    ReclamationCandidate
} from './storage-retention.ts';

export type ReclamationRuntime = StoragePublicationRuntime & Pick<StorageRootRuntime, 'inspectPath'> & {
    readonly transact: typeof withStorageLedger;
    readonly lockCorpus: typeof lockUnreferencedCorpusEntry;
    readonly loadCandidates: () => Promise<typeof readReclamationCandidates>;
};

type ReclamationContext = {
    readonly root: string;
    readonly policy: HistoryPolicy;
    readonly runtime: ReclamationRuntime;
};

async function serializeCompactReplacement(
    target: string,
    maximumBytes: number,
    read: ReclamationRuntime['read']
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
    context: ReclamationContext,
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
        Math.min(previous.bytes - 1, remainingBytes(ledger.maxStoreBytes, ledger.bytes)),
        context.runtime.read
    );
    return content === null ? null : { ...reclaimedArtifact(target), mutation: 'replace', content };
}

async function reserveReclamation(
    runtime: ReclamationRuntime,
    ledger: StorageLedger,
    write: StorageWrite,
    candidate: ReclamationCandidate
): Promise<LedgerChange<PreparedStorageWrite | null>> {
    const pending = prepareStorageWrite(candidate.file, null, write);
    const { claim, contentDigest } = pending;
    const existing = await runtime.inspectEvidence(write.target);
    const admitted = claimStorageWrite(ledger, claim, existing.bytes);
    if (!admitted.value) {
        return { ledger: admitted.ledger, value: null };
    }
    const journal = {
        writer: currentEvidenceWriter(),
        contentDigest,
        retainedBy: null,
        previous: existing.identity,
        prunedFor: candidate.owner
    };
    return {
        ledger: journalStorageClaim(admitted.ledger, claim, journal),
        value: pending
    };
}

async function canReclaimCandidate(
    context: ReclamationContext,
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
    context: ReclamationContext,
    ledger: StorageLedger,
    leases: AsyncDisposableStack,
    readCandidates: typeof readReclamationCandidates
): Promise<LedgerChange<PreparedStorageWrite | null>> {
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

export async function reclaimCompletedEvidence(context: ReclamationContext): Promise<boolean> {
    await using leases = new AsyncDisposableStack();
    const { root, policy, runtime } = context;
    const readCandidates = await runtime.loadCandidates();
    const pending = await runtime.transact(root, policy, async function reserveCandidate(ledger) {
        return await claimReclamation(context, ledger, leases, readCandidates);
    });
    if (pending === null) {
        return false;
    }
    await executeStorageWrite(context, pending);
    return true;
}
