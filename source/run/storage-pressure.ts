import type { HistoryPolicy } from '../config/history-policy.ts';
import {
    historyMaintenanceDeadline,
    HistoryMaintenanceDeferredError,
    withinHistoryMaintenanceBudget
} from './history-maintenance-budget.ts';
import {
    StorageBudgetError,
    type LedgerChange,
    type StorageLedger
} from './storage-ledger.ts';
import { withStorageLedger, type LedgerOperation } from './storage-ledger-store.ts';
import { nodeStoragePublication } from './storage-publication.ts';
import { hasAbandonedStorage, hasExited } from './storage-identity.ts';
import type { reclaimCompletedEvidence, ReclamationRuntime } from './storage-reclamation.ts';

export type PressureRuntime = ReclamationRuntime & {
    readonly recover: (root: string, ledger: StorageLedger) => Promise<StorageLedger>;
    readonly reclaim: typeof reclaimCompletedEvidence;
    readonly clock: () => number;
};

export const nodeStoragePressure: PressureRuntime = {
    ...nodeStoragePublication,
    transact: withStorageLedger,
    async recover(root, ledger) {
        if (!hasAbandonedStorage(ledger, hasExited)) {
            return ledger;
        }
        const { nodeStorageRecovery, reconcileStorageClaims } = await import('./storage-recovery.ts');
        return await reconcileStorageClaims({ root, runtime: nodeStorageRecovery }, ledger);
    },
    async reclaim(context) {
        const { reclaimCompletedEvidence: reclaim } = await import('./storage-reclamation.ts');
        return await reclaim(context);
    },
    async lockCorpus(root, file, read) {
        const { lockUnreferencedCorpusEntry } = await import('./storage-retention.ts');
        return await lockUnreferencedCorpusEntry(root, file, read);
    },
    async loadCandidates() {
        const { readReclamationCandidates: readCandidates } = await import('./storage-retention.ts');
        return readCandidates;
    },
    clock: performance.now.bind(performance)
};
type PressureContext = { readonly root: string; readonly policy: HistoryPolicy; readonly runtime: PressureRuntime; };

const pressureBudgetMilliseconds = 100;

type AdmissionOutcome<Value> =
    { readonly kind: 'admitted'; readonly result: Value; } |
    { readonly kind: 'blocked'; readonly error: unknown; };

async function applyAdmission<Value>(
    ledger: StorageLedger,
    operation: LedgerOperation<Value>
): Promise<LedgerChange<AdmissionOutcome<Value>>> {
    if (ledger.sealed) {
        const error = new Error('Project store accounting could not reconcile an abandoned write.');
        return { ledger, value: { kind: 'blocked', error } };
    }
    try {
        const result = await operation(ledger);
        return { ledger: result.ledger, value: { kind: 'admitted', result: result.value } };
    } catch (error: unknown) {
        return { ledger, value: { kind: 'blocked', error } };
    }
}

async function admitAfterRecovery<Value>(
    context: PressureContext,
    operation: LedgerOperation<Value>
): Promise<AdmissionOutcome<Value>> {
    const { root, policy, runtime } = context;
    return await runtime.transact(root, policy, async function recoverAndAdmit(ledger) {
        return await applyAdmission(
            await runtime.recover(root, ledger),
            operation
        );
    });
}

function canReclaim(error: unknown): error is StorageBudgetError {
    return error instanceof StorageBudgetError && error.reclamationCanHelp();
}

async function reclaimUntilAdmitted<Value>(
    context: PressureContext,
    operation: LedgerOperation<Value>,
    originalError: StorageBudgetError
): Promise<Value> {
    while (await context.runtime.reclaim(context)) {
        const outcome = await admitAfterRecovery(context, operation);
        if (outcome.kind === 'admitted') {
            return outcome.result;
        }
        if (!canReclaim(outcome.error)) {
            throw outcome.error;
        }
    }
    throw originalError;
}

export async function admitStorage<Value>(context: PressureContext, operation: LedgerOperation<Value>): Promise<Value> {
    const outcome = await admitAfterRecovery(context, operation);
    if (outcome.kind === 'admitted') {
        return outcome.result;
    }
    const { error } = outcome;
    if (Number.isFinite(historyMaintenanceDeadline()) || !canReclaim(error)) {
        throw error;
    }
    try {
        return await withinHistoryMaintenanceBudget(
            pressureBudgetMilliseconds,
            async function reclaimSpace() {
                return await reclaimUntilAdmitted(context, operation, error);
            },
            context.runtime.clock
        );
    } catch (reclaimError: unknown) {
        throw reclaimError instanceof HistoryMaintenanceDeferredError ? error : reclaimError;
    }
}
