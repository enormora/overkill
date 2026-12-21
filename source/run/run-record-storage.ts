import { join, dirname } from 'node:path';
import { resolveFailureFollowUp } from '../engine/failure-follow-up-context.ts';
import { withRunnerInfrastructure } from '../execution-ownership.ts';
import type { RunResult } from '../engine/run-result.ts';
import { createDebugArtifactStore, persistDebugResult } from './debug-artifact-storage.ts';
import { writeRecordEvidence, type PublishedEvidence } from './run-record-content.ts';
import {
    completeRecordedRun,
    interruptedRunResult,
    resultWithPersistenceError,
    runRecordPersistenceError,
    type RunRecordPhase
} from './run-record-error.ts';
import { omitOptionalRunEvidence } from './run-storage-omissions.ts';
import { recordedRunResult } from './run-record-result.ts';
import type { SingleRunRecord } from './run-record-types.ts';

export type RunRecordStorage = {
    readonly isDetailed: () => boolean;
    readonly requireDetails: () => void;
    readonly interrupt: (error: unknown, placementTrace: SingleRunRecord['placementTrace']) => Promise<void>;
    readonly current: () => SingleRunRecord;
    readonly recordFacts: (value: SingleRunRecord) => Promise<void>;
    readonly complete: (
        result: RunResult,
        metadata: Pick<SingleRunRecord, 'placementTrace'>,
        release: () => Promise<void>
    ) => Promise<RunResult>;
    readonly persist: (value: SingleRunRecord, phase: RunRecordPhase) => Promise<void>;
    readonly result: (
        result: RunResult,
        status: 'completed' | 'started',
        metadata: Pick<SingleRunRecord, 'placementTrace'>
    ) => Promise<RunResult>;
};

async function preserveFailure(
    storage: RunRecordStorage,
    result: RunResult,
    status: 'completed' | 'started'
): Promise<void> {
    const phase = status === 'completed' ? 'complete' : 'checkpoint';
    try {
        await storage.persist(
            { ...storage.current(), result: recordedRunResult(result), status },
            phase
        );
    } catch {
    }
}

async function recordFailureFollowUp(
    detail: 'compact' | 'detailed',
    current: SingleRunRecord,
    result: RunResult
): Promise<NonNullable<SingleRunRecord['failureFollowUp']>> {
    if (detail === 'compact') {
        return [];
    }
    const resolved = await withRunnerInfrastructure(async function recordFollowUp() {
        return await resolveFailureFollowUp(result);
    });
    return resolved.length === 0 ? current.failureFollowUp ?? [] : resolved;
}

type RecordStorageInput = Parameters<typeof createDebugArtifactStore>[1] & {
    readonly detail: 'compact' | 'detailed';
    readonly committed: (record: PublishedEvidence['history']) => Promise<void>;
};

type PersistRecord = (
    value: SingleRunRecord,
    phase: RunRecordPhase,
    fallback: () => SingleRunRecord | null
) => Promise<boolean>;

async function persistResultProjection(
    value: SingleRunRecord,
    result: RunResult,
    phase: RunRecordPhase,
    persist: PersistRecord
): Promise<RunResult> {
    let reduced = result;
    const omitted = await persist(value, phase, function reduceEvidence() {
        reduced = omitOptionalRunEvidence(result);
        return reduced === result ? null : { ...value, result: recordedRunResult(reduced) };
    });
    return omitted ? reduced : result;
}

export function createRunRecordStorage(
    filePath: string,
    initial: SingleRunRecord,
    store: RecordStorageInput
): RunRecordStorage {
    let current = initial;
    let { detail } = store;
    const debugArtifacts = createDebugArtifactStore(join(dirname(filePath), initial.id, 'debug'), store);
    async function persistRecord(
        value: SingleRunRecord,
        phase: RunRecordPhase,
        fallback: () => SingleRunRecord | null
    ): Promise<boolean> {
        current = value;
        try {
            return await withRunnerInfrastructure(async function writeRunRecord() {
                const persisted = await writeRecordEvidence({
                    filePath,
                    record: value,
                    detail,
                    fallback,
                    write: store.write
                });
                current = persisted.value;
                await store.committed(persisted.history);
                return persisted.value !== value;
            });
        } catch (error: unknown) {
            throw runRecordPersistenceError(filePath, phase, error);
        }
    }
    const storage: RunRecordStorage = {
        isDetailed() {
            return detail === 'detailed';
        },
        requireDetails() {
            detail = 'detailed';
        },
        async interrupt(error, placementTrace) {
            const result = recordedRunResult(interruptedRunResult(error));
            const previousResult = current.result;
            const interruptedResult = previousResult === null ? result : {
                ...previousResult,
                runnerErrors: [ ...previousResult.runnerErrors, ...result.runnerErrors ],
                status: 'failed' as const
            };
            await storage.persist(
                { ...current, result: interruptedResult, placementTrace, status: 'interrupted' },
                'interrupt'
            );
        },
        current() {
            return current;
        },
        async complete(result, metadata, release) {
            return await completeRecordedRun(storage.result(result, 'completed', metadata), release, filePath);
        },
        async recordFacts(value) {
            if (detail === 'detailed') {
                await storage.persist(value, 'facts');
                return;
            }
            current = value;
        },
        async persist(value, phase) {
            await persistRecord(value, phase, function () {
                return null;
            });
        },
        async result(result, status, metadata) {
            const phase = status === 'completed' ? 'complete' : 'checkpoint';
            const persisted = await persistDebugResult(result, debugArtifacts, status === 'completed');
            const failureFollowUp = await recordFailureFollowUp(detail, current, persisted);
            const value = { ...current, ...metadata, failureFollowUp, result: recordedRunResult(persisted), status };
            try {
                return await persistResultProjection(value, persisted, phase, persistRecord);
            } catch (error: unknown) {
                const persistenceError = runRecordPersistenceError(filePath, phase, error);
                const failure = resultWithPersistenceError(persisted, persistenceError, phase);
                await preserveFailure(storage, failure, status);
                return failure;
            }
        }
    };

    return storage;
}
