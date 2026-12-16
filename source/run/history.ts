import { rm } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { createNodeHistoryStorage } from './node-history-storage.ts';
import { createHistoryAccess, type HistoryAccess } from './history-state-access.ts';
import type { readNodeHistorySummaries } from './history-run-summaries.ts';

import { repairHistory } from './history-repair.ts';
import { pruneHistory } from './history-pruning.ts';
import type {
    HistoryOptions,
    HistoryRepairResult,
    HistoryPruneRequest,
    HistoryPruneResult,
    HistoryClearRequest,
    HistoryClearResult,
    History
} from './history-types.ts';
import { resolveStoredConfig } from './project-store.ts';

function currentTimestamp(): string {
    const now = new Date();
    return now.toISOString();
}

export type HistoryRuntime = {
    readonly now: () => string;
    readonly list: typeof readNodeHistorySummaries;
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
        async list() {
            return await runtime.list(store, directory);
        },
        async compact() {
            return await repair('explicit');
        },
        async clear(request: HistoryClearRequest): Promise<HistoryClearResult> {
            z.literal(true).parse(request.confirmed);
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
    return openHistory(createHistoryAccess(options, createNodeHistoryStorage), {
        now: currentTimestamp,
        async list(store, directory) {
            const { readNodeHistorySummaries: readSummaries } = await import('./history-run-summaries.ts');
            return await readSummaries(store, directory);
        },
        repair: repairHistory,
        prune: pruneHistory,
        async remove(target) {
            await rm(target, { recursive: true, force: true });
        }
    });
}

export function createHistory(options: HistoryOptions): History {
    async function open(mode: 'read' | 'write'): Promise<History> {
        const config = await resolveStoredConfig(options.projectRoot, options.config, mode);
        return createLocalHistory({ ...options, config });
    }
    return {
        async list() {
            const history = await open('read');
            return await history.list();
        },
        async compact() {
            const history = await open('write');
            return await history.compact();
        },
        async clear(request) {
            z.literal(true).parse(request.confirmed);
            const history = await open('write');
            return await history.clear(request);
        },
        async prune(request) {
            const history = await open(request.dryRun ? 'read' : 'write');
            return await history.prune(request);
        }
    };
}
