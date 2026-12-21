import { AsyncLocalStorage } from 'node:async_hooks';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { HistoryPolicy } from '../config/history-policy.ts';
import { createNodeFileStore, type FileStore } from '../file-store.ts';
import { acquireHistoryLock } from './history-lock-acquisition.ts';
import { finishStartedHistoryWrite } from './history-maintenance-budget.ts';
import {
    admissionDirectory,
    assertCompatiblePolicy,
    decodeStorageLedger,
    inspectFileBytes,
    retentionPolicy,
    type EvidenceWriter,
    type LedgerChange,
    type StorageLedger
} from './storage-ledger.ts';

export type StorageLedgerRuntime = {
    readonly files: Pick<FileStore, 'read' | 'write'>;
    readonly inspect: typeof inspectFileBytes;
    readonly entries: (root: string) => Promise<readonly string[]>;
    readonly lock: typeof acquireHistoryLock;
};

const nodeLedgerRuntime: StorageLedgerRuntime = {
    files: createNodeFileStore(),
    inspect: inspectFileBytes,
    entries: async function names(root) {
        return await readdir(root);
    },
    lock: acquireHistoryLock
};

type LedgerSnapshot = {
    readonly file: string;
    readonly content: string;
    readonly ledger: StorageLedger;
};

type LedgerCache = {
    readonly match: (file: string, content: string | null) => StorageLedger | undefined;
    readonly remember: (snapshot: LedgerSnapshot) => void;
};

function cacheLastPublishedLedger(): LedgerCache {
    let last: LedgerSnapshot | null = null;
    return {
        match(file, content) {
            return last?.file === file && last.content === content ? last.ledger : undefined;
        },
        remember(snapshot) {
            last = snapshot;
        }
    };
}

type LedgerContext = {
    readonly runtime: StorageLedgerRuntime;
    readonly authority: AsyncLocalStorage<string>;
    readonly cache: LedgerCache;
};

async function readLedger(
    context: LedgerContext,
    root: string,
    file: string,
    policy: HistoryPolicy
): Promise<StorageLedger> {
    const { files, inspect, entries } = context.runtime;
    await inspect(file);
    const content = await files.read(file);
    const ledger = context.cache.match(file, content) ?? decodeStorageLedger(
        policy,
        content === null
            ? { kind: 'new', entries: await entries(root) }
            : { kind: 'stored', content }
    );
    if (context.authority.getStore() === root) {
        return ledger;
    }
    if (ledger.maintenance !== null) {
        throw new Error('Project store has an exclusive maintenance owner. Finish it or rerun overkill history prune.');
    }
    assertCompatiblePolicy(ledger, policy);
    return ledger;
}

export type LedgerOperation<Value> = (ledger: StorageLedger) => LedgerChange<Value> | Promise<LedgerChange<Value>>;

type LockedLedger = {
    readonly file: string;
    readonly error: () => Error | null;
};

async function writeLedgerChange<Value>(
    context: LedgerContext,
    lock: LockedLedger,
    change: LedgerChange<Value>
): Promise<Value> {
    const error = lock.error();
    if (error !== null) {
        throw error;
    }
    const { ledger } = change;
    const content = JSON.stringify(ledger);
    await context.runtime.files.write(lock.file, content);
    context.cache.remember({ file: lock.file, content, ledger });
    return change.value;
}

async function transactStorageLedger<Value>(
    context: LedgerContext,
    root: string,
    policy: HistoryPolicy,
    operation: LedgerOperation<Value>
): Promise<Value> {
    const directory = path.join(root, admissionDirectory);
    const file = path.join(directory, 'ledger.json');
    let lockError: Error | null = null;
    const release = await context.runtime.lock(directory, policy, function compromised(error) {
        lockError = error;
    });
    try {
        const ledger = await readLedger(context, root, file, policy);
        return await writeLedgerChange(
            context,
            {
                file,
                error() {
                    return lockError;
                }
            },
            await operation(ledger)
        );
    } finally {
        await release();
    }
}

async function settleStorageLedger<Value>(
    context: LedgerContext,
    root: string,
    policy: HistoryPolicy,
    operation: LedgerOperation<Value>
): Promise<Value> {
    return await finishStartedHistoryWrite(async function settle() {
        return await transactStorageLedger(context, root, policy, operation);
    });
}

export type StorageMaintenanceIntent = 'adopt-policy' | 'preserve-policy';

type StorageMaintenance = {
    readonly root: string;
    readonly policy: HistoryPolicy;
    readonly intent: StorageMaintenanceIntent;
    readonly writer: EvidenceWriter;
    readonly recover: (ledger: StorageLedger) => Promise<StorageLedger>;
    readonly ownerExited: (owner: EvidenceWriter) => boolean;
};

function hasOutstandingWriters(ledger: StorageLedger): boolean {
    return Object.keys(ledger.claims).length > 0 || Object.keys(ledger.owners).length > 0;
}

function assertMaintenanceAvailable(maintenance: StorageMaintenance, ledger: StorageLedger): void {
    if (ledger.maintenance !== null && !maintenance.ownerExited(ledger.maintenance)) {
        throw new Error('Project store maintenance is active.');
    }
}

function accountingForMaintenance(maintenance: StorageMaintenance, ledger: StorageLedger): StorageLedger {
    if (maintenance.intent === 'adopt-policy') {
        return { ...ledger, sealed: false };
    }
    const { policy } = maintenance;
    assertCompatiblePolicy({ ...ledger, retention: ledger.retention ?? retentionPolicy(policy) }, policy);
    return ledger;
}

async function acquireMaintenance(
    maintenance: StorageMaintenance,
    ledger: StorageLedger
): Promise<LedgerChange<void>> {
    assertMaintenanceAvailable(maintenance, ledger);
    const recovered = await maintenance.recover(accountingForMaintenance(maintenance, ledger));
    if (recovered.sealed || hasOutstandingWriters(recovered)) {
        throw new Error('Project store accounting could not be reconciled or writers are active.');
    }
    return { ledger: { ...recovered, maintenance: maintenance.writer }, value: undefined };
}

function publishPolicy(maintenance: StorageMaintenance, ledger: StorageLedger): LedgerChange<void> {
    const { policy, intent } = maintenance;
    if (intent === 'preserve-policy') {
        return { ledger: { ...ledger, maintenance: null }, value: undefined };
    }
    if (ledger.bytes > policy.maxStoreBytes) {
        throw new Error('The remaining evidence exceeds the requested project store limit.');
    }
    return {
        ledger: {
            ...ledger,
            maxRunBytes: policy.maxRunBytes,
            maxStoreBytes: policy.maxStoreBytes,
            retention: retentionPolicy(policy),
            maintenance: null
        },
        value: undefined
    };
}

async function ownStorageMaintenance<Value>(
    context: LedgerContext,
    maintenance: StorageMaintenance,
    operation: () => Promise<Value>
): Promise<Value> {
    const { root, policy } = maintenance;
    return await context.authority.run(root, async function maintain() {
        await transactStorageLedger(context, root, policy, acquireMaintenance.bind(null, maintenance));
        try {
            const result = await operation();
            await settleStorageLedger(context, root, policy, publishPolicy.bind(null, maintenance));
            return result;
        } catch (error: unknown) {
            await settleStorageLedger(context, root, policy, function releaseMaintenance(ledger) {
                return { ledger: { ...ledger, maintenance: null }, value: undefined };
            });
            throw error;
        }
    });
}

const pruningSchema = z.object({ pruned: z.record(z.string(), z.string()).default({}) });

async function readPruning(root: string, files: StorageLedgerRuntime['files']): Promise<ReadonlySet<string>> {
    const file = path.join(root, admissionDirectory, 'ledger.json');
    const content = await files.read(file);
    const pruning = content === null ? null : pruningSchema.parse(JSON.parse(content));
    return new Set(
        Object.keys(pruning?.pruned ?? {}).map(function relativeEvidencePath(key) {
            return key.slice('file:'.length);
        })
    );
}

async function findPrunedEvidencePaths(context: LedgerContext, root: string): Promise<ReadonlySet<string>> {
    try {
        return await readPruning(root, context.runtime.files);
    } catch {
        return new Set();
    }
}

type LedgerTransaction = <Value>(
    root: string,
    policy: HistoryPolicy,
    operation: LedgerOperation<Value>
) => Promise<Value>;
export type StorageLedgerStore = {
    readonly withStorageLedger: LedgerTransaction;
    readonly finishStorageLedger: LedgerTransaction;
    readonly maintainStoragePolicy: <Value>(
        maintenance: StorageMaintenance,
        operation: () => Promise<Value>
    ) => Promise<Value>;
    readonly readPrunedEvidencePaths: (root: string) => Promise<ReadonlySet<string>>;
};

export function createStorageLedgerStore(runtime: StorageLedgerRuntime): StorageLedgerStore {
    const context = { runtime, authority: new AsyncLocalStorage<string>(), cache: cacheLastPublishedLedger() };
    return {
        async withStorageLedger<Value>(root: string, policy: HistoryPolicy, operation: LedgerOperation<Value>) {
            return await transactStorageLedger(context, root, policy, operation);
        },
        async finishStorageLedger<Value>(root: string, policy: HistoryPolicy, operation: LedgerOperation<Value>) {
            return await settleStorageLedger(context, root, policy, operation);
        },
        async maintainStoragePolicy<Value>(maintenance: StorageMaintenance, operation: () => Promise<Value>) {
            return await ownStorageMaintenance(context, maintenance, operation);
        },
        readPrunedEvidencePaths: findPrunedEvidencePaths.bind(null, context)
    };
}

export const {
    withStorageLedger,
    finishStorageLedger,
    maintainStoragePolicy,
    readPrunedEvidencePaths
} = createStorageLedgerStore(nodeLedgerRuntime);
