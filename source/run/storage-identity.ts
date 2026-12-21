import { hostname } from 'node:os';
import { inspectStorePath } from './project-store-location.ts';
import { checkHistoryMaintenanceBudget } from './history-maintenance-budget.ts';
import type { EvidenceWriter, StorageLedger } from './storage-ledger.ts';

export function currentEvidenceWriter(): EvidenceWriter {
    return { host: hostname(), pid: process.pid };
}

export function hasExited(writer: EvidenceWriter): boolean {
    if (process.pid === writer.pid || hostname() !== writer.host) {
        return false;
    }
    try {
        process.kill(writer.pid, 0);
        return false;
    } catch (error: unknown) {
        return error instanceof Error && Reflect.get(error, 'code') === 'ESRCH';
    }
}

export async function inspectFileIdentity(file: string): Promise<string | null> {
    const status = await inspectStorePath(file);
    if (status === null) {
        return null;
    }
    if (!status.isFile()) {
        throw new Error(`Invalid stored evidence file: ${file}`);
    }
    return `${status.dev}:${status.ino}`;
}

export function hasAbandonedStorage(ledger: StorageLedger, exited: typeof hasExited): boolean {
    const abandonedClaim = Object.values(ledger.claims).some(function (claim) {
        checkHistoryMaintenanceBudget();
        return claim.journal !== null && exited(claim.journal.writer);
    });
    return abandonedClaim || Object.values(ledger.owners).some(function (owner) {
        checkHistoryMaintenanceBudget();
        return exited(owner);
    });
}
