import { AsyncLocalStorage } from 'node:async_hooks';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { HistoryPolicy } from '../config/history-policy.ts';
import { createNodeFileStore } from '../file-store.ts';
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

const maintenanceAuthority = new AsyncLocalStorage<string>();

async function readLedger(root: string, file: string, policy: HistoryPolicy): Promise<StorageLedger> {
    const files = createNodeFileStore();
    await inspectFileBytes(file);
    const content = await files.read(file);
    const ledger = decodeStorageLedger(
        policy,
        content === null
            ? { kind: 'new', entries: await readdir(root) }
            : { kind: 'stored', content }
    );
    if (maintenanceAuthority.getStore() === root) {
        return ledger;
    }
    if (ledger.maintenance !== null) {
        throw new Error('Project store has an exclusive maintenance owner. Finish it or rerun overkill history prune.');
    }
    assertCompatiblePolicy(ledger, policy);
    return ledger;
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

export type LedgerOperation<Value> = (ledger: StorageLedger) => LedgerChange<Value> | Promise<LedgerChange<Value>>;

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

export async function finishStorageLedger<Value>(
    root: string,
    policy: HistoryPolicy,
    operation: LedgerOperation<Value>
): Promise<Value> {
    return await finishStartedHistoryWrite(async function settle() {
        return await withStorageLedger(root, policy, operation);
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

export async function maintainStoragePolicy<Value>(
    maintenance: StorageMaintenance,
    operation: () => Promise<Value>
): Promise<Value> {
    const { root, policy } = maintenance;
    return await maintenanceAuthority.run(root, async function maintain() {
        await withStorageLedger(root, policy, acquireMaintenance.bind(null, maintenance));
        try {
            const result = await operation();
            await finishStorageLedger(root, policy, publishPolicy.bind(null, maintenance));
            return result;
        } catch (error: unknown) {
            await finishStorageLedger(root, policy, function releaseMaintenance(ledger) {
                return { ledger: { ...ledger, maintenance: null }, value: undefined };
            });
            throw error;
        }
    });
}

const pruningSchema = z.object({ pruned: z.record(z.string(), z.string()).default({}) });

async function readPruning(root: string): Promise<ReadonlySet<string>> {
    const file = path.join(root, admissionDirectory, 'ledger.json');
    const content = await createNodeFileStore().read(file);
    const pruning = content === null ? null : pruningSchema.parse(JSON.parse(content));
    return new Set(
        Object.keys(pruning?.pruned ?? {}).map(function relativeEvidencePath(key) {
            return key.slice('file:'.length);
        })
    );
}

export async function readPrunedEvidencePaths(root: string): Promise<ReadonlySet<string>> {
    try {
        return await readPruning(root);
    } catch {
        return new Set();
    }
}
