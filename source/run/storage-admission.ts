import { randomUUID } from 'node:crypto';
import { mkdir, open, readdir, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { defaultHistoryPolicy, type HistoryPolicy } from '../config/history-policy.ts';
import { currentRunIdentity } from '../execution-ownership.ts';
import { createNodeFileStore, type FileStore } from '../file-store.ts';
import { inspectStorePath } from './project-store-location.ts';
import {
    admissionDirectory,
    assignCompletionSpace,
    claimStorageWrite,
    settleStorageWrite,
    finishStorageLedger,
    inspectFileBytes,
    observePublication,
    withStorageLedger,
    type StorageMutation,
    type WriteClaim
} from './storage-ledger.ts';

export const storeControlFiles = createNodeFileStore();

type BytePolicy = Pick<HistoryPolicy, 'lockTimeoutMilliseconds' | 'maxRunBytes' | 'maxStoreBytes'>;
type StorageWrite = {
    readonly target: string;
    readonly mutation: StorageMutation;
    readonly content: Uint8Array | string;
    readonly shared: boolean;
    readonly required: boolean;
};

async function prepareAdmission(root: string): Promise<string> {
    await mkdir(root, { recursive: true });
    const canonical = await realpath(root);
    const directory = path.join(canonical, admissionDirectory);
    await mkdir(directory, { recursive: true });
    const status = await inspectStorePath(directory);
    if (status?.isDirectory() !== true) {
        throw new Error('Invalid project store accounting directory.');
    }
    return canonical;
}

function evidencePath(root: string, target: string): string {
    const file = path.relative(root, target);
    const [ top ] = file.split(path.sep);
    if (top === '' || top === '..' || top === admissionDirectory || path.isAbsolute(file)) {
        throw new Error(`Invalid project evidence path: ${target}`);
    }
    return file;
}

async function verifyEvidenceParents(root: string, file: string): Promise<void> {
    let directory = root;
    const parents = file.split(path.sep).slice(0, -1);
    for (const segment of parents) {
        directory = path.join(directory, segment);
        const status = await inspectStorePath(directory);
        if (status !== null && !status.isDirectory()) {
            throw new Error(`Invalid project evidence directory: ${directory}`);
        }
    }
}

async function publishEvidence(target: string, temporary: string, content: StorageWrite['content']): Promise<void> {
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(temporary, content, { flag: 'wx' });
    await rename(temporary, target);
}

async function applyStorageWrite(root: string, claim: WriteClaim, content: StorageWrite['content']): Promise<void> {
    const destination = path.join(root, claim.file);
    if (claim.mutation === 'append') {
        await using capture = await open(destination, 'a');
        await capture.writeFile(content);
    } else if (claim.temporary === null) {
        await rm(destination, { force: true });
    } else {
        await publishEvidence(destination, path.join(root, claim.temporary), content);
    }
}

function describeSettlement(mutation: StorageMutation): 'appended' | 'published' | 'removed' {
    const outcomes = { append: 'appended', remove: 'removed', create: 'published', replace: 'published' } as const;
    return outcomes[mutation];
}

function prepareWriteClaim(file: string, run: string | null, write: StorageWrite): WriteClaim {
    const { content, mutation, required } = write;
    const temporary = mutation === 'remove' || mutation === 'append' ? null : `${file}.${randomUUID()}.tmp`;
    const bytes = typeof content === 'string' ? Buffer.byteLength(content) : content.byteLength;
    return { file, temporary, run, bytes, required, mutation };
}

async function cancelStorageWrite(root: string, policy: HistoryPolicy, claim: WriteClaim): Promise<void> {
    if (claim.mutation === 'append') {
        return;
    }
    if (claim.temporary !== null) {
        await rm(path.join(root, claim.temporary), { force: true });
    }
    await finishStorageLedger(root, policy, async function cancelWrite(ledger) {
        return settleStorageWrite(
            ledger,
            { claim, outcome: 'unchanged', retainedBy: claim.run },
            await observePublication(root, claim)
        );
    });
}

async function publishReservedEvidence(
    root: string,
    policy: HistoryPolicy,
    claim: WriteClaim,
    content: StorageWrite['content']
): Promise<void> {
    try {
        await applyStorageWrite(root, claim, content);
    } catch (error: unknown) {
        try {
            await cancelStorageWrite(root, policy, claim);
        } catch (cleanupError: unknown) {
            throw new AggregateError([ error, cleanupError ], 'Evidence write and cleanup failed.', {
                cause: cleanupError
            });
        }
        throw error;
    }
}

async function executeStorageWrite(
    root: string,
    policy: HistoryPolicy,
    claim: WriteClaim,
    write: StorageWrite
): Promise<void> {
    await publishReservedEvidence(root, policy, claim, write.content);
    const outcome = describeSettlement(claim.mutation);
    const retainedBy = write.shared ? null : claim.run;
    const finished = await finishStorageLedger(root, policy, async function finishWrite(ledger) {
        return settleStorageWrite(ledger, { claim, outcome, retainedBy }, await observePublication(root, claim));
    });
    if (!finished) {
        throw new Error(`Project store accounting differs after publishing evidence: ${claim.file}`);
    }
}

export type StorageAdmission = FileStore & {
    readonly completionSpace: (run: string, bytes: number) => Promise<void>;
    readonly writeRequired: FileStore['write'];
    readonly writeShared: FileStore['write'];
    readonly append: (target: string, chunk: Uint8Array) => Promise<void>;
    readonly remove: (target: string) => Promise<void>;
};

export function createNodeStorageAdmission(root: string, policy: BytePolicy, run: string | null): StorageAdmission {
    const { read } = storeControlFiles;
    const lockPolicy = { ...defaultHistoryPolicy, ...policy };
    let prepared: Promise<string> | null = null;
    async function mutate(write: StorageWrite): Promise<void> {
        prepared = prepared ?? prepareAdmission(root);
        const canonical = await prepared;
        const file = evidencePath(canonical, path.resolve(canonical, path.relative(root, write.target)));
        await verifyEvidenceParents(canonical, file);
        const claim = prepareWriteClaim(file, run, write);
        const admitted = await withStorageLedger(canonical, lockPolicy, async function claimWrite(ledger) {
            return claimStorageWrite(ledger, claim, await inspectFileBytes(path.join(canonical, file)));
        });
        if (!admitted) {
            throw new Error(`Project store accounting differs from stored evidence: ${file}`);
        }
        await executeStorageWrite(canonical, lockPolicy, claim, write);
    }
    return {
        read,
        async completionSpace(owner, bytes) {
            prepared = prepared ?? prepareAdmission(root);
            const canonical = await prepared;
            await withStorageLedger(canonical, lockPolicy, function holdCompletionBytes(ledger) {
                return assignCompletionSpace(ledger, owner, bytes);
            });
        },
        async writeRequired(target, content) {
            await mutate({ target, content, shared: false, required: true, mutation: 'replace' });
        },
        async create(target, content) {
            await mutate({ target, content, shared: false, required: false, mutation: 'create' });
        },
        async write(target, content) {
            await mutate({ target, content, shared: false, required: false, mutation: 'replace' });
        },
        async writeShared(target, content) {
            await mutate({ target, content, shared: true, required: true, mutation: 'replace' });
        },
        async append(target, content) {
            await mutate({ target, content, shared: false, required: false, mutation: 'append' });
        },
        async remove(target) {
            await mutate({ target, content: '', shared: false, required: false, mutation: 'remove' });
        }
    };
}

export async function removeStoredEvidence(
    store: Pick<StorageAdmission, 'remove'>,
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

export function writeSharedRunEvidence(root: string, policy: HistoryPolicy): FileStore['write'] {
    return async function writeShared(file, content) {
        const run = currentRunIdentity()?.id ?? null;
        await createNodeStorageAdmission(root, policy, run).writeShared(file, content);
    };
}
