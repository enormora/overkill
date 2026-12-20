import path from 'node:path';
import { removeStoredEvidence } from './storage-publication.ts';
import { createNodeStorageAdmission } from './storage-admission.ts';
import { compactRunRecord } from './compact-run-record.ts';
import type { RecordCatalogInput } from './history-retention-metadata.ts';
import { checkHistoryMaintenanceBudget } from './history-maintenance-budget.ts';
import { readRequiredCompactHistory } from './history-storage.ts';
import { retainCompactHistory } from './compact-history.ts';
import { readRetentionCatalog, selectHistoryRemovals } from './history-retention-records.ts';
import type { HistoryOptions, HistoryPruneRequest, HistoryPruneResult } from './history-types.ts';

type PruneContext = {
    readonly directory: string;
    readonly policy: HistoryOptions['config']['history'];
    readonly store: RecordCatalogInput['store'];
};
export type HistoryRetentionRuntime = {
    readonly now: () => string;
    readonly catalog: typeof readRetentionCatalog;
    readonly remove: (target: string) => Promise<void>;
};
type RetentionContext = PruneContext & { readonly runtime: HistoryRetentionRuntime; };
type RetentionWrite = Pick<RetentionContext, 'directory' | 'runtime' | 'store'> & {
    readonly next: ReturnType<typeof retainCompactHistory>;
    readonly downgrades: readonly string[];
    readonly result: HistoryPruneResult;
    readonly metadata: Awaited<ReturnType<typeof readRetentionCatalog>>['metadata'];
    readonly artifactDirectories: readonly string[];
};

async function updateRetentionMetadata(store: PruneContext['store'], file: string, content: string): Promise<void> {
    if (await store.read(file) !== content) {
        await store.write(file, content);
    }
}

async function writeArtifactRetention(input: RetentionWrite): Promise<void> {
    const { store, metadata, artifactDirectories, result } = input;
    const retainedArtifacts = artifactDirectories.filter(function retainedArtifact(value) {
        return !result.paths.includes(value);
    });
    for (const target of retainedArtifacts) {
        checkHistoryMaintenanceBudget();
        const retained = metadata.get(path.basename(target));
        await updateRetentionMetadata(store, path.join(target, 'retention.json'), JSON.stringify(retained));
    }
}
async function compactDetailedRecords(input: RetentionWrite): Promise<void> {
    for (const file of input.downgrades) {
        checkHistoryMaintenanceBudget();
        const source = await input.store.read(file);
        if (source === null) {
            throw new Error('Record disappeared during retention.');
        }
        checkHistoryMaintenanceBudget();
        const compact = compactRunRecord(JSON.parse(source));
        await input.store.write(file, JSON.stringify({ ...compact, detailAvailability: 'pruned' }));
    }
}
async function applyRetention(input: RetentionWrite): Promise<void> {
    const { store, directory, next, result } = input;
    await writeArtifactRetention(input);
    await compactDetailedRecords(input);
    for (const target of result.paths) {
        checkHistoryMaintenanceBudget();
        await input.runtime.remove(target);
    }
    await updateRetentionMetadata(store, path.join(directory, 'history', 'index.json'), JSON.stringify(next));
}

function currentTimestamp(): string {
    const now = new Date();
    return now.toISOString();
}
function removalResult(
    request: HistoryPruneRequest,
    paths: readonly string[],
    before: RetentionWrite['next'],
    after: RetentionWrite['next']
): HistoryPruneResult {
    return {
        compactedRecords: 0,
        kind: request.dryRun ? 'dry-run' : 'applied',
        diagnostics: [],
        paths,
        removedSummaries: before.summaries.length - after.summaries.length,
        removedCases: before
            .checkouts
            .flatMap(function (entry) {
                return entry.cases;
            })
            .length -
            after
                .checkouts
                .flatMap(function (entry) {
                    return entry.cases;
                })
                .length,
        removedWorkEntries: before
            .checkouts
            .flatMap(function (entry) {
                return entry.durations.entries;
            })
            .length -
            after
                .checkouts
                .flatMap(function (entry) {
                    return entry.durations.entries;
                })
                .length
    };
}
async function prepareRetention(context: RetentionContext, request: HistoryPruneRequest): Promise<RetentionWrite> {
    const now = context.runtime.now();
    const index = await readRequiredCompactHistory(context.store, context.directory);
    const catalog = await context.runtime.catalog({
        store: context.store,
        runs: path.join(context.directory, 'runs'),
        index,
        policy: context.policy,
        now
    });
    const removals = selectHistoryRemovals(catalog, path.join(context.directory, 'runs'), context.policy, now);
    const next = retainCompactHistory(
        {
            ...index,
            summaries: index.summaries.map(function replayAvailability(value) {
                return { ...value, replayable: value.replayable && removals.detailedRecords.has(value.id) };
            })
        },
        context.policy,
        now
    );
    const artifactDirectories = Array.from(
        new Set([
            ...catalog.artifactDirectories,
            ...Array
                .from(removals.successfulRuns, function successfulRunDirectory(id) {
                    return path.join(context.directory, 'runs', id);
                })
        ])
    );
    const downgrades = catalog.records.filter(function expiredDetails(file) {
        const id = path.basename(file, '.json');
        return removals.retainedRecords.has(id) && !removals.detailedRecords.has(id) &&
            catalog.metadata.get(id)?.detail === 'detailed';
    });
    const result = removalResult(request, [ ...removals.removedRecords, ...removals.removedArtifacts ], index, next);
    return {
        ...context,
        downgrades,
        next,
        metadata: catalog.metadata,
        artifactDirectories,
        result: {
            ...result,
            compactedRecords: downgrades.length
        }
    };
}
export async function applyHistoryRetention(
    context: PruneContext,
    request: HistoryPruneRequest,
    runtime: HistoryRetentionRuntime
): Promise<HistoryPruneResult> {
    const write = await prepareRetention({ ...context, runtime }, request);
    if (!request.dryRun) {
        await applyRetention(write);
    }
    return write.result;
}

export function createHistoryRemover(
    directory: string,
    policy: PruneContext['policy']
): (target: string) => Promise<void> {
    const files = createNodeStorageAdmission(directory, policy, null);
    return async function removeHistoryEvidence(target) {
        await removeStoredEvidence(files, target, checkHistoryMaintenanceBudget);
    };
}

export async function pruneHistory(context: PruneContext, request: HistoryPruneRequest): Promise<HistoryPruneResult> {
    return await applyHistoryRetention(context, request, {
        now: currentTimestamp,
        catalog: readRetentionCatalog,
        remove: createHistoryRemover(context.directory, context.policy)
    });
}
