import { createNodeHistoryStorage } from './node-history-storage.ts';
import { createHistoryAccess } from './history-state-access.ts';
import { openHistory } from './history-operations.ts';

import { createHistoryRemover, pruneHistory } from './history-pruning.ts';
import {
    assertHistoryClearConfirmed,
    parseHistoryScope,
    type HistoryOptions,
    type History
} from './history-types.ts';
import { resolveStoredCheckout, resolveStoredConfig } from './project-store.ts';

function currentTimestamp(): string {
    const now = new Date();
    return now.toISOString();
}

function createLocalHistory(options: HistoryOptions): History {
    const access = createHistoryAccess(options, createNodeHistoryStorage);
    return openHistory(access, {
        now: currentTimestamp,
        async checkout(directory) {
            return await resolveStoredCheckout(directory, options.projectRoot, options.config);
        },
        async list(store, directory, scope) {
            const { readNodeHistorySummaries: readSummaries } = await import('./history-run-summaries.ts');
            return await readSummaries(store, directory, scope);
        },
        async repair(store, context) {
            const { repairHistory } = await import('./history-repair.ts');
            return await repairHistory(store, context);
        },
        prune: pruneHistory,
        async maintain(directory, policy, intent, operation) {
            const { maintainStoredEvidence } = await import('./storage-maintenance.ts');
            return await maintainStoredEvidence(directory, policy, intent, operation);
        },
        async previewPolicy(directory, policy) {
            const { previewStoragePolicy } = await import('./recorded-storage-policy.ts');
            return await previewStoragePolicy(directory, policy);
        },
        remove: createHistoryRemover(access.directory, access.policy)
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
            const config = await resolveStoredConfig(options.projectRoot, options.config, 'write');
            const { readStorePolicy } = await import('./recorded-storage-policy.ts');
            const history = await readStorePolicy(config.runtimeStateDir, config.history);
            return await createLocalHistory({ ...options, config: { ...config, history } }).compact();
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
