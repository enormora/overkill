import type { FileStore } from '../file-store.ts';
import type { RunnerError } from '../engine/run-result.ts';
import { prepareMergedRecordContent } from './merged-record-content.ts';
import { serializeRunDiagnostics } from './run-record-result.ts';
import { runRecordPersistenceError } from './run-record-error.ts';
import { historyRecordSchema } from './history-record.ts';
import type { HistoryStorage } from './history-storage-types.ts';
import { publishRunHistory } from './history-storage.ts';
import type { MergeResultsCommand, MergedRunRecord } from './merge-results-types.ts';

export type MergedRecordStorage = {
    readonly current: () => MergedRunRecord;
    readonly persist: (status: MergedRunRecord['status']) => Promise<void>;
    readonly retainErrors: (errors: readonly RunnerError[]) => void;
    readonly release: () => Promise<void>;
};
export type MergedRecordRuntime = {
    readonly files: Pick<FileStore, 'write'>;
    readonly history: HistoryStorage;
    readonly now: () => string;
};
export async function openMergedRecordStorage(
    command: MergeResultsCommand,
    initial: MergedRunRecord,
    runtime: MergedRecordRuntime
): Promise<MergedRecordStorage> {
    const { files: store, history } = runtime;
    const content = prepareMergedRecordContent(initial, command);
    const { file, directory } = content;
    const release = await history.beginRun(initial.id, 'bounded');
    let current = content.record;
    let committedStartedAt: string | null = null;
    function retainErrors(errors: readonly RunnerError[]): void {
        if (errors.length === 0) {
            return;
        }
        const diagnostics = serializeRunDiagnostics({
            resourceChecks: [],
            artifacts: [],
            perTest: [],
            runnerErrors: errors
        });
        current = {
            ...current,
            result: {
                ...current.result,
                status: 'failed',
                runnerErrors: [
                    ...current.result.runnerErrors,
                    ...diagnostics.runnerErrors
                ]
            }
        };
    }
    async function write(): Promise<void> {
        committedStartedAt = null;
        await store.write(file, content.serialize(current));
        await publishRunHistory(history, historyRecordSchema.parse(current), {
            directory,
            policy: command.config.history,
            now: runtime.now(),
            testFamily: current.facts.execution.testFamily
        });
        if (current.status === 'completed') {
            committedStartedAt = current.startedAt;
        }
    }
    async function persist(status: MergedRunRecord['status']): Promise<void> {
        current = { ...current, status };
        try {
            await write();
        } catch (error: unknown) {
            const failure = runRecordPersistenceError(file, status === 'completed' ? 'complete' : 'checkpoint', error);
            retainErrors([ failure.runnerError() ]);
            try {
                await store.write(file, content.serialize(current));
            } catch {}
        }
    }
    return {
        current() {
            return current;
        },
        persist,
        retainErrors,
        async release() {
            await release(committedStartedAt);
        }
    };
}
