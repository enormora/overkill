import { hash, randomUUID } from 'node:crypto';
import { mkdir, open, readdir, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createNodeFileStore, type FileStore } from '../file-store.ts';
import type { HistoryPolicy } from '../config/history-policy.ts';
import { inspectStorePath } from './project-store-location.ts';
import {
    admissionDirectory,
    recordStagedFile,
    settleStorageWrite,
    inspectEvidenceFile,
    observePublication,
    type StorageMutation,
    type WriteClaim
} from './storage-ledger.ts';
import { finishStorageLedger } from './storage-ledger-store.ts';
import { inspectFileIdentity } from './storage-identity.ts';

export type StorageWrite = {
    readonly target: string;
    readonly mutation: StorageMutation;
    readonly content: Uint8Array | string;
    readonly shared: boolean;
    readonly required: boolean;
};

export type PreparedStorageWrite = {
    readonly claim: WriteClaim;
    readonly write: StorageWrite;
    readonly contentDigest: string | null;
};

type RecordStagedIdentity = (identity: string) => Promise<void>;
type EvidencePathStatus = {
    readonly isDirectory: () => boolean;
};

export type StoragePublicationRuntime = {
    readonly read: FileStore['read'];
    readonly inspectEvidence: typeof inspectEvidenceFile;
    readonly observePublication: typeof observePublication;
    readonly publish: (
        target: string,
        temporary: string,
        content: StorageWrite['content'],
        staged: RecordStagedIdentity | null
    ) => Promise<void>;
    readonly append: (target: string, content: StorageWrite['content']) => Promise<void>;
    readonly remove: (target: string) => Promise<void>;
    readonly finishLedger: typeof finishStorageLedger;
};

export type StorageRootRuntime = {
    readonly prepareDirectory: (target: string) => Promise<void>;
    readonly canonicalize: (target: string) => Promise<string>;
    readonly inspectPath: (target: string) => Promise<EvidencePathStatus | null>;
};

export async function prepareStorageRoot(root: string, runtime: StorageRootRuntime): Promise<string> {
    await runtime.prepareDirectory(root);
    const canonical = await runtime.canonicalize(root);
    const directory = path.join(canonical, admissionDirectory);
    await runtime.prepareDirectory(directory);
    const status = await runtime.inspectPath(directory);
    if (status?.isDirectory() !== true) {
        throw new Error('Invalid project store accounting directory.');
    }
    return canonical;
}

type AdmissionContext = {
    readonly root: string;
    readonly policy: HistoryPolicy;
    readonly runtime: StoragePublicationRuntime;
};

export async function verifyEvidenceParents(
    root: string,
    file: string,
    runtime: Pick<StorageRootRuntime, 'inspectPath'>
): Promise<void> {
    let directory = root;
    const parents = file.split(path.sep).slice(0, -1);
    for (const segment of parents) {
        directory = path.join(directory, segment);
        const status = await runtime.inspectPath(directory);
        if (status !== null && !status.isDirectory()) {
            throw new Error(`Invalid project evidence directory: ${directory}`);
        }
    }
}

async function publishEvidence(
    target: string,
    temporary: string,
    content: StorageWrite['content'],
    staged: RecordStagedIdentity | null
): Promise<void> {
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(temporary, content, { flag: 'wx' });
    if (staged !== null) {
        const identity = await inspectFileIdentity(temporary);
        if (identity === null) {
            throw new Error('Temporary evidence disappeared before publication.');
        }
        await staged(identity);
    }
    await rename(temporary, target);
}

async function applyStorageWrite(
    context: AdmissionContext,
    pending: PreparedStorageWrite
): Promise<void> {
    const { root, runtime } = context;
    const { claim, write: { content }, contentDigest } = pending;
    const destination = path.join(root, claim.file);
    if (claim.mutation === 'append') {
        await runtime.append(destination, content);
    } else if (claim.temporary === null) {
        await runtime.remove(destination);
    } else {
        const stage = contentDigest === null
            ? async function stageIdentity(identity: string) {
                await runtime.finishLedger(root, context.policy, function persistIdentity(ledger) {
                    return recordStagedFile(ledger, claim.file, identity);
                });
            }
            : null;
        await runtime.publish(destination, path.join(root, claim.temporary), content, stage);
    }
}

function describeSettlement(mutation: StorageMutation): 'appended' | 'published' | 'removed' {
    const outcomes = { append: 'appended', remove: 'removed', create: 'published', replace: 'published' } as const;
    return outcomes[mutation];
}

const maximumTextPublicationDigestBytes = 65_536;

function fingerprintTextPublication(content: StorageWrite['content'], bytes: number): string | null {
    return typeof content === 'string' && bytes <= maximumTextPublicationDigestBytes ? hash('sha256', content) : null;
}

export function prepareStorageWrite(file: string, run: string | null, write: StorageWrite): PreparedStorageWrite {
    const { content, mutation, required } = write;
    const temporary = mutation === 'remove' || mutation === 'append' ? null : `${file}.${randomUUID()}.tmp`;
    const bytes = typeof content === 'string' ? Buffer.byteLength(content) : content.byteLength;
    const contentDigest = temporary === null ? null : fingerprintTextPublication(content, bytes);
    return { claim: { file, temporary, run, bytes, required, mutation }, write, contentDigest };
}

async function cancelStorageWrite(context: AdmissionContext, claim: WriteClaim): Promise<void> {
    const { root, policy, runtime } = context;
    if (claim.mutation === 'append') {
        return;
    }
    if (claim.temporary !== null) {
        await runtime.remove(path.join(root, claim.temporary));
    }
    await runtime.finishLedger(root, policy, async function cancelWrite(ledger) {
        return settleStorageWrite(
            ledger,
            { claim, outcome: 'unchanged', retainedBy: claim.run },
            await runtime.observePublication(root, claim)
        );
    });
}

async function publishReservedEvidence(
    context: AdmissionContext,
    pending: PreparedStorageWrite
): Promise<void> {
    try {
        await applyStorageWrite(context, pending);
    } catch (error: unknown) {
        try {
            await cancelStorageWrite(context, pending.claim);
        } catch (cleanupError: unknown) {
            throw new AggregateError([ error, cleanupError ], 'Evidence write and cleanup failed.', {
                cause: cleanupError
            });
        }
        throw error;
    }
}

export async function executeStorageWrite(
    context: AdmissionContext,
    pending: PreparedStorageWrite
): Promise<void> {
    const { root, policy, runtime } = context;
    const { claim, write } = pending;
    await publishReservedEvidence(context, pending);
    const outcome = describeSettlement(claim.mutation);
    const retainedBy = write.shared ? null : claim.run;
    const finished = await runtime.finishLedger(root, policy, async function finishWrite(ledger) {
        return settleStorageWrite(
            ledger,
            { claim, outcome, retainedBy },
            await runtime.observePublication(root, claim)
        );
    });
    if (!finished) {
        throw new Error(`Project store accounting differs after publishing evidence: ${claim.file}`);
    }
}

export const nodeStoragePublication: StoragePublicationRuntime & StorageRootRuntime = {
    read: createNodeFileStore().read,
    async prepareDirectory(target) {
        await mkdir(target, { recursive: true });
    },
    canonicalize: realpath,
    inspectPath: inspectStorePath,
    inspectEvidence: inspectEvidenceFile,
    observePublication,
    publish: publishEvidence,
    async append(target, content) {
        await using capture = await open(target, 'a');
        await capture.writeFile(content);
    },
    async remove(target) {
        await rm(target, { force: true });
    },
    finishLedger: finishStorageLedger
};

export async function removeStoredEvidence(
    store: Pick<StoragePublicationRuntime, 'remove'>,
    target: string,
    checkBudget: () => void
): Promise<void> {
    checkBudget();
    const status = await inspectStorePath(target);
    if (status?.isDirectory() !== true) {
        await store.remove(target);
        return;
    }
    const children = await readdir(target);
    for (const name of children) {
        await removeStoredEvidence(store, path.join(target, name), checkBudget);
    }
    await rmdir(target);
}
