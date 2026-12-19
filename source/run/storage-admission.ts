import { randomUUID } from 'node:crypto';
import { mkdir, open, readdir, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { defaultHistoryPolicy, type HistoryPolicy } from '../config/history-policy.ts';
import { currentRunIdentity } from '../execution-ownership.ts';
import { createNodeFileStore, type FileStore } from '../file-store.ts';
import { inspectStorePath } from './project-store-location.ts';
import {
    admissionDirectory,
    adjustCaptureSpace,
    assignCompletionSpace,
    claimStorageWrite,
    settleStorageWrite,
    finishStorageLedger,
    inspectFileBytes,
    observePublication,
    releaseRunSpace,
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

type EvidencePathStatus = {
    readonly isDirectory: () => boolean;
};

export type StorageAdmissionRuntime = {
    readonly read: FileStore['read'];
    readonly prepareDirectory: (target: string) => Promise<void>;
    readonly canonicalize: (target: string) => Promise<string>;
    readonly inspectPath: (target: string) => Promise<EvidencePathStatus | null>;
    readonly inspectBytes: typeof inspectFileBytes;
    readonly observePublication: typeof observePublication;
    readonly publish: (target: string, temporary: string, content: StorageWrite['content']) => Promise<void>;
    readonly append: (target: string, content: StorageWrite['content']) => Promise<void>;
    readonly remove: (target: string) => Promise<void>;
    readonly withLedger: typeof withStorageLedger;
    readonly finishLedger: typeof finishStorageLedger;
};

type AdmissionContext = {
    readonly root: string;
    readonly policy: HistoryPolicy;
    readonly runtime: StorageAdmissionRuntime;
};

async function prepareAdmission(root: string, runtime: StorageAdmissionRuntime): Promise<string> {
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

function evidencePath(root: string, target: string): string {
    const file = path.relative(root, target);
    const [ top ] = file.split(path.sep);
    if (top === '' || top === '..' || top === admissionDirectory || path.isAbsolute(file)) {
        throw new Error(`Invalid project evidence path: ${target}`);
    }
    return file;
}

async function verifyEvidenceParents(root: string, file: string, runtime: StorageAdmissionRuntime): Promise<void> {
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

async function publishEvidence(target: string, temporary: string, content: StorageWrite['content']): Promise<void> {
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(temporary, content, { flag: 'wx' });
    await rename(temporary, target);
}

async function applyStorageWrite(
    context: AdmissionContext,
    claim: WriteClaim,
    content: StorageWrite['content']
): Promise<void> {
    const { root, runtime } = context;
    const destination = path.join(root, claim.file);
    if (claim.mutation === 'append') {
        await runtime.append(destination, content);
    } else if (claim.temporary === null) {
        await runtime.remove(destination);
    } else {
        await runtime.publish(destination, path.join(root, claim.temporary), content);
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
    claim: WriteClaim,
    content: StorageWrite['content']
): Promise<void> {
    try {
        await applyStorageWrite(context, claim, content);
    } catch (error: unknown) {
        try {
            await cancelStorageWrite(context, claim);
        } catch (cleanupError: unknown) {
            throw new AggregateError([ error, cleanupError ], 'Evidence write and cleanup failed.', {
                cause: cleanupError
            });
        }
        throw error;
    }
}

async function executeStorageWrite(
    context: AdmissionContext,
    claim: WriteClaim,
    write: StorageWrite
): Promise<void> {
    const { root, policy, runtime } = context;
    await publishReservedEvidence(context, claim, write.content);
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

export type StorageAdmission = Pick<FileStore, 'create' | 'read'> & {
    readonly directory: string;
    readonly write: (target: string, content: Uint8Array | string) => Promise<void>;
    readonly completionSpace: (run: string, bytes: number) => Promise<void>;
    readonly adjustCaptureSpace: (delta: number) => Promise<void>;
    readonly releaseRunSpace: (run: string) => Promise<void>;
    readonly writeRequired: FileStore['write'];
    readonly writeShared: FileStore['write'];
    readonly append: (target: string, chunk: Uint8Array) => Promise<void>;
    readonly remove: (target: string) => Promise<void>;
};

export function createStorageAdmission(
    root: string,
    policy: BytePolicy,
    run: string | null,
    runtime: StorageAdmissionRuntime
): StorageAdmission {
    const { read } = runtime;
    const lockPolicy = { ...defaultHistoryPolicy, ...policy };
    let prepared: Promise<string> | null = null;
    async function prepareStore(): Promise<string> {
        prepared = prepared ?? prepareAdmission(root, runtime);
        return await prepared;
    }
    async function mutate(write: StorageWrite): Promise<void> {
        const canonical = await prepareStore();
        const file = evidencePath(canonical, path.resolve(canonical, path.relative(root, write.target)));
        await verifyEvidenceParents(canonical, file, runtime);
        const claim = prepareWriteClaim(file, run, write);
        const admitted = await runtime.withLedger(canonical, lockPolicy, async function claimWrite(ledger) {
            return claimStorageWrite(ledger, claim, await runtime.inspectBytes(path.join(canonical, file)));
        });
        if (!admitted) {
            throw new Error(`Project store accounting differs from stored evidence: ${file}`);
        }
        await executeStorageWrite({ root: canonical, policy: lockPolicy, runtime }, claim, write);
    }
    return {
        directory: root,
        read,
        async completionSpace(owner, bytes) {
            const canonical = await prepareStore();
            await runtime.withLedger(canonical, lockPolicy, function holdCompletionBytes(ledger) {
                return assignCompletionSpace(ledger, owner, bytes);
            });
        },
        async adjustCaptureSpace(delta) {
            if (run === null) {
                throw new Error('Provisional capture requires a run owner.');
            }
            await runtime.withLedger(await prepareStore(), lockPolicy, function reserveCapture(ledger) {
                return adjustCaptureSpace(ledger, run, delta);
            });
        },
        async releaseRunSpace(owner) {
            await runtime.finishLedger(await prepareStore(), lockPolicy, function releaseReservations(ledger) {
                return releaseRunSpace(ledger, owner);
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

const nodeAdmissionRuntime: StorageAdmissionRuntime = {
    read: storeControlFiles.read,
    async prepareDirectory(target) {
        await mkdir(target, { recursive: true });
    },
    canonicalize: realpath,
    inspectPath: inspectStorePath,
    inspectBytes: inspectFileBytes,
    observePublication,
    publish: publishEvidence,
    async append(target, content) {
        await using capture = await open(target, 'a');
        await capture.writeFile(content);
    },
    async remove(target) {
        await rm(target, { force: true });
    },
    withLedger: withStorageLedger,
    finishLedger: finishStorageLedger
};

export function createNodeStorageAdmission(root: string, policy: BytePolicy, run: string | null): StorageAdmission {
    return createStorageAdmission(root, policy, run, nodeAdmissionRuntime);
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
