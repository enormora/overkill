import path from 'node:path';
import type { previewStoragePolicy } from './recorded-storage-policy.ts';
import type { maintainStoredEvidence } from './storage-maintenance.ts';
import { historyMaintenanceDeadline } from './history-maintenance-budget.ts';
import type { HistoryAccess } from './history-state-access.ts';
import type { readNodeHistorySummaries } from './history-run-summaries.ts';
import type { repairHistory } from './history-repair.ts';
import type { pruneHistory } from './history-pruning.ts';
import {
    assertHistoryClearConfirmed,
    parseHistoryScope,
    type History,
    type ResolvedHistoryScope,
    type HistoryRepairResult,
    type HistoryPruneRequest,
    type HistoryPruneResult,
    type HistoryClearRequest,
    type HistoryClearResult
} from './history-types.ts';

export type HistoryRuntime = {
    readonly now: () => string;
    readonly list: typeof readNodeHistorySummaries;
    readonly checkout: (directory: string) => Promise<string | null>;
    readonly repair: typeof repairHistory;
    readonly prune: typeof pruneHistory;
    readonly maintain: typeof maintainStoredEvidence;
    readonly previewPolicy: typeof previewStoragePolicy;
    readonly remove: (path: string) => Promise<void>;
};
export function openHistory(access: HistoryAccess, runtime: HistoryRuntime): History {
    const {
        directory,
        policy,
        store,
        guarded,
        assertIdle,
        assertOwnedLocation,
        diagnostics,
        removeAbandonedOwners
    } = access;
    async function repair(): Promise<HistoryRepairResult> {
        const result = await runtime.repair(
            {
                ...store,
                async withLock(operation) {
                    return await guarded(async function repairIdleHistory() {
                        await assertOwnedLocation();
                        await assertIdle();
                        return await runtime.maintain(
                            directory,
                            policy,
                            'preserve-policy',
                            async function repairLedger() {
                                const repaired = await operation();
                                await removeAbandonedOwners(runtime.remove);
                                return repaired;
                            }
                        );
                    });
                }
            },
            { directory, policy, now: runtime.now(), mode: 'explicit' }
        );
        return { ...result, diagnostics: [ ...diagnostics(), ...result.diagnostics ] };
    }
    return {
        async list(scope) {
            const parsed = parseHistoryScope(scope);
            const resolved: ResolvedHistoryScope = parsed === 'project'
                ? { kind: 'project' }
                : { kind: 'checkout', checkout: await runtime.checkout(directory) };
            return await runtime.list(store, directory, resolved);
        },
        async compact() {
            return await repair();
        },
        async clear(request: HistoryClearRequest): Promise<HistoryClearResult> {
            assertHistoryClearConfirmed(request.confirmed);
            return await guarded(async function clearHistory() {
                await assertOwnedLocation();
                await assertIdle();
                const paths = [ 'runs', 'history', 'duration-history', 'active-runs' ]
                    .map(function ownedPath(name) {
                        return path.join(directory, name);
                    });
                return await runtime.maintain(
                    directory,
                    policy,
                    'preserve-policy',
                    async function clearStoredHistory() {
                        for (const target of paths) {
                            await runtime.remove(target);
                        }
                        return { paths, diagnostics: diagnostics() };
                    }
                );
            });
        },
        async prune(request: HistoryPruneRequest): Promise<HistoryPruneResult> {
            return await guarded(async function pruneIdleHistory() {
                await assertOwnedLocation();
                await assertIdle();
                async function applyPruning(): Promise<HistoryPruneResult> {
                    const result = await runtime.prune({ directory, policy, store }, request);
                    if (!request.dryRun) {
                        await removeAbandonedOwners(runtime.remove);
                    }
                    return result;
                }
                const result = request.dryRun || Number.isFinite(historyMaintenanceDeadline())
                    ? await applyPruning()
                    : await runtime.maintain(directory, policy, 'adopt-policy', applyPruning);
                const policyPreview = request.dryRun ? await runtime.previewPolicy(directory, policy) : [];
                return { ...result, diagnostics: [ ...diagnostics(), ...result.diagnostics, ...policyPreview ] };
            });
        }
    };
}
