import { createHistoryAccess } from './history-state-access.ts';
import { retainCompactHistory } from './compact-history.ts';
import { readRequiredCompactHistory } from './history-storage.ts';
import type { HistoryOptions } from './history-types.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';
import type { RunSelection } from './run-types.ts';
import { resolveLastFailedSelection } from './run-selection.ts';

type CheckoutHistoryAccess = { readonly policy: HistoryOptions['config']['history']; readonly timestamp: string; };

async function readCheckoutHistory(
    store: Parameters<typeof readRequiredCompactHistory>[0],
    directory: string,
    checkout: string | null,
    access: CheckoutHistoryAccess
): ReturnType<typeof readRequiredCompactHistory> {
    const index = await readRequiredCompactHistory(store, directory);
    const checkouts = checkout === null ? [] : index.checkouts.filter(function (entry) {
        return entry.checkout === checkout;
    });
    return retainCompactHistory({ ...index, checkouts }, access.policy, access.timestamp);
}

export async function readLastFailedSelection(
    selection: RunSelection,
    options: HistoryOptions,
    dependencies: Pick<RunOrchestratorDependencies, 'createHistoryStorage' | 'resolveStoredCheckout' | 'wallClock'>
): Promise<RunSelection> {
    const { directory, store } = createHistoryAccess(options, dependencies.createHistoryStorage);
    const checkout = await dependencies.resolveStoredCheckout(directory, options.projectRoot, options.config);
    const now = new Date(dependencies.wallClock.currentUnixEpochMilliseconds);
    const retained = await readCheckoutHistory(store, directory, checkout, {
        policy: options.config.history,
        timestamp: now.toISOString()
    });
    const [ history ] = retained.checkouts;
    const failedCases = (history?.cases ?? [])
        .filter(function lastOutcomeFailed(entry) {
            return entry.observations[0]?.status === 'failed';
        })
        .map(function identity(entry) {
            return entry.identity;
        });
    const completed = new Set(
        retained
            .receipts
            .filter(function committed(receipt) {
                return receipt.state === 'completed';
            })
            .map(function runId(receipt) {
                return receipt.id;
            })
    );
    const failedWork = (history?.durations.entries ?? [])
        .filter(function lastOutcomeFailed(entry) {
            return entry
                .familyVerdicts
                .find(function committed(verdict) {
                    return completed.has(verdict.runId);
                })
                ?.status === 'failed';
        })
        .map(function identity(entry) {
            return entry.work;
        });
    return resolveLastFailedSelection(selection, failedCases, failedWork);
}
