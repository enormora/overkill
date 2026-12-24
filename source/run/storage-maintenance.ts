import path from 'node:path';
import type { HistoryPolicy } from '../config/history-policy.ts';
import { currentEvidenceWriter, hasExited } from './storage-identity.ts';
import { maintainStoragePolicy, withStorageLedger, type StorageMaintenanceIntent } from './storage-ledger-store.ts';
import { nodeStoragePressure } from './storage-pressure.ts';
import { reclaimCompletedEvidence } from './storage-reclamation.ts';
import { nodeStoragePublication, prepareStorageRoot } from './storage-publication.ts';
import {
    admissionDirectory,
    assertCompatiblePolicy,
    decodeStorageLedger,
    excessBytes,
    type StorageLedger
} from './storage-ledger.ts';
import {
    assertStorageInventory,
    nodeStorageRecovery,
    reconcileLegacyReservations,
    reconcileStorageClaims
} from './storage-recovery.ts';

async function reconcileMaintenance(
    root: string,
    intent: StorageMaintenanceIntent,
    ledger: StorageLedger
): Promise<StorageLedger> {
    const current = await reconcileStorageClaims({ root, runtime: nodeStorageRecovery }, ledger);
    const recovered = await reconcileLegacyReservations({ root, runtime: nodeStorageRecovery }, current);
    if (
        intent === 'preserve-policy' || recovered.sealed ||
        Object.keys(recovered.claims).length > 0 || Object.keys(recovered.owners).length > 0
    ) {
        return recovered;
    }
    await assertStorageInventory({ root, runtime: nodeStorageRecovery }, recovered);
    const { recoverCompletedEvidence } = await import('./storage-retention.ts');
    return await recoverCompletedEvidence(root, recovered, nodeStoragePublication.read);
}

async function reclaimToRequestedLimit(root: string, policy: HistoryPolicy): Promise<void> {
    async function exceedsRequestedLimit(): Promise<boolean> {
        return await withStorageLedger(root, policy, function describeSpace(ledger) {
            return { ledger, value: excessBytes(policy.maxStoreBytes, ledger.bytes) > 0 };
        });
    }
    while (await exceedsRequestedLimit()) {
        if (!await reclaimCompletedEvidence({ root, policy, runtime: nodeStoragePressure })) {
            break;
        }
    }
}

export async function maintainStoredEvidence<Value>(
    directory: string,
    policy: HistoryPolicy,
    intent: StorageMaintenanceIntent,
    operation: () => Promise<Value>
): Promise<Value> {
    const root = await prepareStorageRoot(directory, nodeStoragePublication);
    const maintenance = {
        root,
        policy,
        intent,
        writer: currentEvidenceWriter(),
        ownerExited: hasExited,
        recover: reconcileMaintenance.bind(null, root, intent)
    };
    return await maintainStoragePolicy(maintenance, async function maintain() {
        const result = await operation();
        if (intent === 'adopt-policy') {
            await reclaimToRequestedLimit(root, policy);
        }
        return result;
    });
}

export async function previewStoragePolicy(root: string, policy: HistoryPolicy): Promise<readonly string[]> {
    const content = await nodeStoragePublication.read(path.join(root, admissionDirectory, 'ledger.json'));
    if (content === null) {
        return [];
    }
    const ledger = decodeStorageLedger(policy, { kind: 'stored', content });
    try {
        assertCompatiblePolicy(ledger, policy);
        return [];
    } catch {
        const excess = excessBytes(policy.maxStoreBytes, ledger.bytes);
        return [
            'A successful history prune will adopt the configured shared-store policy.',
            ...excess === 0 ? [] : [ `At least ${excess} accounted bytes must be released before adoption.` ]
        ];
    }
}
