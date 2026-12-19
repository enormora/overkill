import { randomUUID } from 'node:crypto';
import { mkdir, open, readdir, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { HistoryPolicy } from '../config/history-policy.ts';
import { createNodeFileStore, type FileStore } from '../file-store.ts';
import { hasFileError, inspectStorePath } from './project-store-location.ts';
import {
    admissionDirectory,
    assignCompletionSpace,
    claimStorageWrite,
    settleStorageWrite,
    withStorageLedger,
    type StorageMutation
} from './storage-ledger.ts';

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
    try {
        await mkdir(directory);
    } catch (error: unknown) {
        if (!hasFileError(error, 'EEXIST')) {
            throw error;
        }
    }
    const status = await inspectStorePath(directory);
    if (status?.isDirectory() !== true) {
        throw new Error('Invalid project store accounting directory.');
    }
    return canonical;
}

async function resolveEvidencePath(root: string, target: string): Promise<string> {
    const file = path.relative(root, target);
    const [ top, ...segments ] = file.split(path.sep);
    if (top === undefined || top === '' || top === '..' || top === admissionDirectory || path.isAbsolute(file)) {
        throw new Error(`Invalid project evidence path: ${target}`);
    }
    let directory = root;
    const parents = [ top, ...segments ].slice(0, -1);
    for (const segment of parents) {
        directory = path.join(directory, segment);
        const status = await inspectStorePath(directory);
        if (status !== null && !status.isDirectory()) {
            throw new Error(`Invalid project evidence directory: ${directory}`);
        }
    }
    return file;
}

async function publishEvidence(target: string, temporary: string, content: StorageWrite['content']): Promise<void> {
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(temporary, content, { flag: 'wx' });
    await rename(temporary, target);
}

export type StorageAdmission = FileStore & {
    readonly completionSpace: (run: string, bytes: number) => Promise<void>;
    readonly writeRequired: FileStore['write'];
    readonly writeShared: FileStore['write'];
    readonly append: (target: string, chunk: Uint8Array) => Promise<void>;
    readonly remove: (target: string) => Promise<void>;
};

export function createNodeStorageAdmission(root: string, policy: BytePolicy, run: string | null): StorageAdmission {
    const { read } = createNodeFileStore();
    let prepared: Promise<string> | null = null;
    async function mutate({ target, mutation, content, shared, required }: StorageWrite): Promise<void> {
        prepared = prepared ?? prepareAdmission(root);
        const canonical = await prepared;
        const file = await resolveEvidencePath(canonical, path.resolve(canonical, path.relative(root, target)));
        const destination = path.join(canonical, file);
        const temporary = mutation === 'remove' || mutation === 'append' ? null : `${file}.${randomUUID()}.tmp`;
        const bytes = typeof content === 'string' ? Buffer.byteLength(content) : content.byteLength;
        const claim = { file, temporary, run, bytes, required, mutation };
        const admitted = withStorageLedger(canonical, policy, function claimWrite(database) {
            return claimStorageWrite(database, canonical, claim);
        });
        if (!admitted) {
            throw new Error(`Project store accounting differs from stored evidence: ${file}`);
        }
        try {
            if (mutation === 'append') {
                await using capture = await open(destination, 'a');
                await capture.writeFile(content);
            } else if (temporary === null) {
                await rm(destination, { force: true });
            } else {
                await publishEvidence(destination, path.join(canonical, temporary), content);
            }
        } catch (error: unknown) {
            if (mutation === 'append') {
                throw error;
            }
            if (temporary !== null) {
                await rm(path.join(canonical, temporary), { force: true });
            }
            withStorageLedger(canonical, policy, function cancelWrite(database) {
                settleStorageWrite(database, canonical, claim, 'unchanged', run);
            });
            throw error;
        }
        const finished = withStorageLedger(canonical, policy, function finishWrite(database) {
            const outcome = mutation === 'remove' ? 'removed' : mutation === 'append' ? 'appended' : 'published';
            return settleStorageWrite(database, canonical, claim, outcome, shared ? null : run);
        });
        if (!finished) {
            throw new Error(`Project store accounting differs after publishing evidence: ${file}`);
        }
    }
    return {
        read,
        async completionSpace(owner, bytes) {
            prepared = prepared ?? prepareAdmission(root);
            const canonical = await prepared;
            withStorageLedger(canonical, policy, function holdCompletionBytes(database) {
                assignCompletionSpace(database, owner, bytes);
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
