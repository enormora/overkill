import path from 'node:path';
import { defaultHistoryPolicy, type HistoryPolicy } from '../config/history-policy.ts';
import { currentRunIdentity } from '../execution-ownership.ts';
import { createNodeFileStore, type FileStore } from '../file-store.ts';
import {
    admissionDirectory,
    adjustCaptureSpace,
    assertStorageWriter,
    assignCompletionSpace,
    claimStorageWrite,
    journalStorageClaim,
    registerCompletedEvidence,
    retainStorageOwner,
    releaseRunSpace
} from './storage-ledger.ts';
import type { withStorageLedger } from './storage-ledger-store.ts';
import {
    executeStorageWrite,
    prepareStorageWrite,
    prepareStorageRoot,
    nodeStoragePublication,
    verifyEvidenceParents,
    type StoragePublicationRuntime,
    type StorageRootRuntime,
    type StorageWrite
} from './storage-publication.ts';
import { replaySource } from './replay-context.ts';
import { admitStorage, nodeStoragePressure } from './storage-pressure.ts';
import { currentEvidenceWriter } from './storage-identity.ts';

export const storeControlFiles = createNodeFileStore();

type BytePolicy =
    Partial<HistoryPolicy> &
    Pick<HistoryPolicy, 'lockTimeoutMilliseconds' | 'maxRunBytes' | 'maxStoreBytes'>;
export type StorageAdmissionRuntime = StoragePublicationRuntime & StorageRootRuntime & {
    readonly withLedger: typeof withStorageLedger;
};

function evidencePath(root: string, target: string): string {
    const file = path.relative(root, target);
    const [ top ] = file.split(path.sep);
    if (top === '' || top === '..' || top === admissionDirectory || path.isAbsolute(file)) {
        throw new Error(`Invalid project evidence path: ${target}`);
    }
    return file;
}

export type StorageAdmission = Pick<FileStore, 'create' | 'read'> & {
    readonly directory: string;
    readonly write: (target: string, content: Uint8Array | string) => Promise<void>;
    readonly completionSpace: (run: string, bytes: number) => Promise<void>;
    readonly adjustCaptureSpace: (delta: number) => Promise<void>;
    readonly releaseRunSpace: (run: string) => Promise<void>;
    readonly completed: (id: string, startedAt: string) => Promise<void>;
    readonly pin: (owner: string, runs: readonly string[]) => Promise<void>;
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
        prepared = prepared ?? prepareStorageRoot(root, runtime);
        return await prepared;
    }
    async function mutate(write: StorageWrite): Promise<void> {
        const canonical = await prepareStore();
        const file = evidencePath(canonical, path.resolve(canonical, path.relative(root, write.target)));
        await verifyEvidenceParents(canonical, file, runtime);
        const pending = prepareStorageWrite(file, run, write);
        const { claim, contentDigest } = pending;
        const writer = currentEvidenceWriter();
        const admitted = await runtime.withLedger(canonical, lockPolicy, async function claimWrite(ledger) {
            assertStorageWriter(ledger, run, writer);
            const existing = await runtime.inspectEvidence(path.join(canonical, file));
            const reservation = claimStorageWrite(ledger, claim, existing.bytes);
            if (!reservation.value) {
                return reservation;
            }
            return {
                ...reservation,
                ledger: journalStorageClaim(reservation.ledger, claim, {
                    writer,
                    contentDigest,
                    retainedBy: write.shared ? null : run,
                    previous: existing.identity,
                    prunedFor: null
                })
            };
        });
        if (!admitted) {
            throw new Error(`Project store accounting differs from stored evidence: ${file}`);
        }
        await executeStorageWrite({ root: canonical, policy: lockPolicy, runtime }, pending);
    }
    return {
        directory: root,
        read,
        async completionSpace(owner, bytes) {
            const canonical = await prepareStore();
            await runtime.withLedger(canonical, lockPolicy, function holdCompletionBytes(ledger) {
                return assignCompletionSpace(
                    retainStorageOwner(ledger, owner, currentEvidenceWriter(), replaySource()),
                    owner,
                    bytes
                );
            });
        },
        async adjustCaptureSpace(delta) {
            if (run === null) {
                throw new Error('Provisional capture requires a run owner.');
            }
            await runtime.withLedger(await prepareStore(), lockPolicy, function reserveCapture(ledger) {
                return adjustCaptureSpace(
                    retainStorageOwner(ledger, run, currentEvidenceWriter(), replaySource()),
                    run,
                    delta
                );
            });
        },
        async releaseRunSpace(owner) {
            await runtime.finishLedger(await prepareStore(), lockPolicy, function releaseReservations(ledger) {
                assertStorageWriter(ledger, owner, currentEvidenceWriter());
                return releaseRunSpace(ledger, owner);
            });
        },
        async pin(owner, runs) {
            const canonical = await prepareStore();
            await runtime.withLedger(canonical, lockPolicy, function protectSources(ledger) {
                const writer = currentEvidenceWriter();
                const owned = runs.reduce(
                    function (current, source) {
                        return retainStorageOwner(current, owner, writer, source);
                    },
                    ledger
                );
                return { ledger: owned, value: undefined };
            });
        },
        async completed(id, startedAt) {
            await runtime.finishLedger(await prepareStore(), lockPolicy, function rememberCompleted(ledger) {
                assertStorageWriter(ledger, id, currentEvidenceWriter());
                const completed = registerCompletedEvidence(ledger, { id, startedAt });
                return releaseRunSpace(completed.ledger, id);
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
    ...nodeStoragePublication,
    async withLedger(root, policy, operation) {
        return await admitStorage({ root, policy, runtime: nodeStoragePressure }, operation);
    }
};

export function createNodeStorageAdmission(root: string, policy: BytePolicy, run: string | null): StorageAdmission {
    return createStorageAdmission(root, policy, run, nodeAdmissionRuntime);
}

export function writeSharedRunEvidence(root: string, policy: HistoryPolicy): FileStore['write'] {
    return async function writeShared(file, content) {
        const run = currentRunIdentity()?.id ?? null;
        await createNodeStorageAdmission(root, policy, run).writeShared(file, content);
    };
}
