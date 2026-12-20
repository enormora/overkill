import path from 'node:path';
import { createNodeStorageAdmission, removeStoredEvidence } from './storage-admission.ts';
import { checkHistoryMaintenanceBudget } from './history-maintenance-budget.ts';
import { createNodeHistoryStorage } from './node-history-storage.ts';
import { createHistoryAccess, type HistoryAccess } from './history-state-access.ts';
import type { readNodeHistorySummaries } from './history-run-summaries.ts';

import { repairHistory } from './history-repair.ts';
import { pruneHistory } from './history-pruning.ts';
import {
    assertHistoryClearConfirmed,
    parseHistoryScope,
    type ResolvedHistoryScope,
    type HistoryOptions,
    type HistoryRepairResult,
    type HistoryPruneRequest,
    type HistoryPruneResult,
    type HistoryClearRequest,
    type HistoryClearResult,
    type History
} from './history-types.ts';
import { resolveStoredCheckout, resolveStoredConfig } from './project-store.ts';

function currentTimestamp(): string {
    const now = new Date();
    return now.toISOString();
}

export type HistoryRuntime = {
    readonly now: () => string;
    readonly list: typeof readNodeHistorySummaries;
    readonly checkout: (directory: string) => Promise<string | null>;
    readonly repair: typeof repairHistory;
    readonly prune: typeof pruneHistory;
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
    async function repair(mode: 'automatic' | 'explicit'): Promise<HistoryRepairResult> {
        const result = await runtime.repair(
            {
                ...store,
                async withLock(operation) {
                    return await guarded(async function repairIdleHistory() {
                        await assertOwnedLocation();
                        await assertIdle();
                        const operationResult = await operation();
                        if (mode === 'explicit') {
                            await removeAbandonedOwners();
                        }
                        return operationResult;
                    });
                }
            },
            { directory, policy, now: runtime.now(), mode }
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
            return await repair('explicit');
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
                for (const target of paths) {
                    await runtime.remove(target);
                }
                return { paths, diagnostics: diagnostics() };
            });
        },
        async prune(request: HistoryPruneRequest): Promise<HistoryPruneResult> {
            return await guarded(async function pruneIdleHistory() {
                await assertOwnedLocation();
                await assertIdle();
                const result = await runtime.prune({ directory, policy, store }, request);
                if (!request.dryRun) {
                    await removeAbandonedOwners();
                }
                return { ...result, diagnostics: [ ...diagnostics(), ...result.diagnostics ] };
            });
        }
    };
}

function createLocalHistory(options: HistoryOptions): History {
    const access = createHistoryAccess(options, createNodeHistoryStorage);
    const files = createNodeStorageAdmission(access.directory, access.policy, null);
    return openHistory(access, {
        now: currentTimestamp,
        async checkout(directory) {
            return await resolveStoredCheckout(directory, options.projectRoot, options.config);
        },
        async list(store, directory, scope) {
            const { readNodeHistorySummaries: readSummaries } = await import('./history-run-summaries.ts');
            return await readSummaries(store, directory, scope);
        },
        repair: repairHistory,
        prune: pruneHistory,
        async remove(target) {
            await removeStoredEvidence(files, target, checkHistoryMaintenanceBudget);
        }
    });
}

export function createHistory(options: HistoryOptions): History {
    async function open(mode: 'read' | 'write'): Promise<History> {
        const config = await resolveStoredConfig(options.projectRoot, options.config, mode);
        return createLocalHistory({ ...options, config });
    }
    return {
        async list(scope) {
            const parsed = parseHistoryScope(scope);
            const history = await open('read');
            return await history.list(parsed);
        },
        async compact() {
            const history = await open('write');
            return await history.compact();
        },
        async clear(request) {
            assertHistoryClearConfirmed(request.confirmed);
            const history = await open('write');
            return await history.clear(request);
        },
        async prune(request) {
            const history = await open(request.dryRun ? 'read' : 'write');
            return await history.prune(request);
        }
    };
}
