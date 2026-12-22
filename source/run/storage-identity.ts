import { hostname } from 'node:os';
import { checkHistoryMaintenanceBudget } from './history-maintenance-budget.ts';
import {
    describeFileIdentity,
    inspectRegularEvidenceFile,
    type EvidenceWriter,
    type StorageLedger
} from './storage-ledger.ts';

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
    const status = await inspectRegularEvidenceFile(file);
    return status === null ? null : describeFileIdentity(status);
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
