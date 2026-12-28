import path from 'node:path';
import type { HistoryPolicy } from '../config/history-policy.ts';
import { historyOperationError } from './history-state-error.ts';
import {
    admissionDirectory,
    assertCompatiblePolicy,
    decodeStorageLedger,
    excessBytes,
    type StorageLedger
} from './storage-ledger.ts';
import { nodeStoragePublication } from './storage-publication.ts';

async function readStoredLedger(root: string, policy: HistoryPolicy): Promise<StorageLedger | null> {
    const content = await nodeStoragePublication.read(path.join(root, admissionDirectory, 'ledger.json'));
    return content === null ? null : decodeStorageLedger(policy, { kind: 'stored', content });
}

async function readRepairableLedger(root: string, policy: HistoryPolicy): Promise<StorageLedger | null> {
    try {
        return await readStoredLedger(root, policy);
    } catch (error: unknown) {
        throw historyOperationError(error);
    }
}

function recordedPolicy(ledger: StorageLedger, configured: HistoryPolicy): HistoryPolicy {
    const { retention, maxRunBytes, maxStoreBytes } = ledger;
    return { ...configured, ...retention, maxRunBytes, maxStoreBytes };
}

export async function readStorePolicy(directory: string, configured: HistoryPolicy): Promise<HistoryPolicy> {
    const ledger = await readRepairableLedger(directory, configured);
    return ledger === null ? configured : recordedPolicy(ledger, configured);
}

export async function previewStoragePolicy(root: string, policy: HistoryPolicy): Promise<readonly string[]> {
    const ledger = await readStoredLedger(root, policy);
    if (ledger === null) {
        return [];
    }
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
