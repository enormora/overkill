import { createClock } from '@enormora/clock';
import { createNodeStorageAdmission } from './storage-admission.ts';
import { createNodeHistoryStorage } from './node-history-storage.ts';
import { openMergedRecordStorage, type MergedRecordStorage } from './merged-record-storage.ts';
import type { MergeResultsCommand, MergedRunRecord } from './merge-results-types.ts';
import { resolveStoredConfig } from './project-store.ts';

type MergedRecordSetup = {
    readonly command: MergeResultsCommand;
    readonly storage: MergedRecordStorage;
};

export async function createMergedRecordStorage(
    command: MergeResultsCommand,
    initial: MergedRunRecord
): Promise<MergedRecordSetup> {
    const config = await resolveStoredConfig(command.cwd, command.config, 'write');
    const resolved = { ...command, config };
    const files = createNodeStorageAdmission(config.runtimeStateDir, config.history, initial.id);
    await files.pin(
        initial.id,
        initial.lineage.map(function (entry) {
            return entry.id;
        })
    );
    try {
        const storage = await openMergedRecordStorage(resolved, initial, {
            files: { write: files.writeRequired },
            history: createNodeHistoryStorage(config.runtimeStateDir, config.history),
            now() {
                const now = new Date(createClock().currentUnixEpochMilliseconds);
                return now.toISOString();
            }
        });
        return { command: resolved, storage };
    } catch (error: unknown) {
        await files.releaseRunSpace(initial.id);
        throw error;
    }
}
