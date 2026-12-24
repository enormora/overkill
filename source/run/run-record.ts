import path from 'node:path';
import { withRunnerInfrastructure } from '../execution-ownership.ts';
import { runtimeStatePath, profileFamilyId } from '../config/types.ts';
import type { RunResult } from '../engine/run-result.ts';
import { recordedRunPlan } from './recorded-run-plan.ts';
import { publishRunHistory } from './history-storage.ts';
import { createRunRecordStorage } from './run-record-storage.ts';
import type { SingleRunRecord, RunRecordCoverage } from './run-record-types.ts';
import { initialRecord, type RunRecordDependencies, type RunRecordInput } from './run-record-input.ts';
import type { RunFacts, RunnerResult, CollectedRunPlan, ResolvedRun } from './run-types.ts';

export type RunRecordSession = {
    readonly requireDetails: () => void;
    readonly complete: (result: RunResult) => Promise<RunnerResult>;
    readonly checkpointResult: (result: RunResult) => Promise<RunResult>;
    readonly id: string;
    readonly startedAt: string;
    readonly interrupt: (error: unknown) => Promise<void>;
    readonly path: string;
    readonly retainPlacementTrace: (trace: SingleRunRecord['placementTrace']) => void;
    readonly recordResolvedRun: (run: ResolvedRun) => Promise<void>;
    readonly recordFacts: (facts: RunFacts, replayPlan: CollectedRunPlan | null) => Promise<void>;
    readonly start: (coverage: RunRecordCoverage | null) => Promise<void>;
};

type RunOwnership = {
    readonly release: Awaited<ReturnType<RunRecordDependencies['history']['beginRun']>> | null;
    readonly committedStartedAt: string | null;
};

export function createRunRecordSession(
    cwd: string,
    input: RunRecordInput,
    dependencies: RunRecordDependencies
): RunRecordSession {
    const value = initialRecord(cwd, input, dependencies);
    const filePath = path.resolve(
        input.projectRoot,
        runtimeStatePath(input.config.runtimeStateDir),
        'runs',
        `${value.id}.json`
    );
    const directory = path.dirname(path.dirname(filePath));
    let ownership: RunOwnership = { release: null, committedStartedAt: null };
    const storage = createRunRecordStorage(filePath, value, {
        detail: dependencies.detail,
        async write(recordPath, content) {
            await dependencies.store.write(recordPath, content, {
                directory,
                policy: input.config.history,
                run: value.id,
                required: recordPath === filePath
            });
        },
        async committed(record) {
            ownership = { ...ownership, committedStartedAt: null };
            const now = new Date(dependencies.wallClock.currentUnixEpochMilliseconds);
            await publishRunHistory(dependencies.history, record, {
                directory,
                policy: input.config.history,
                now: now.toISOString(),
                testFamily: profileFamilyId(input.profile)
            });
            if (record.status === 'completed') {
                ownership = { ...ownership, committedStartedAt: record.startedAt };
            }
        }
    });

    let placementTrace: SingleRunRecord['placementTrace'] = null;
    let maintenance: Promise<readonly string[]> | null = null;
    async function releaseRecordedOwner(): Promise<void> {
        const { release, committedStartedAt } = ownership;
        ownership = { release: null, committedStartedAt: null };
        await withRunnerInfrastructure(async function releaseOwnership() {
            await release?.(committedStartedAt);
        });
    }
    const session: RunRecordSession = {
        requireDetails: storage.requireDetails,
        async recordResolvedRun(run) {
            const replayPlan = storage.isDetailed() ? recordedRunPlan(run) : null;
            await session.recordFacts(run.facts, replayPlan);
        },
        async checkpointResult(result) {
            return await storage.result(result, 'started', { placementTrace });
        },
        async complete(result) {
            const completed = await storage.complete(result, { placementTrace }, releaseRecordedOwner);
            if (value.request.recordForMerge) {
                return {
                    ...completed,
                    context: {
                        id: value.id,
                        startedAt: value.startedAt,
                        facts: storage.current().facts ?? completed.preparationFacts
                    },
                    maintenanceDiagnostics: []
                };
            }
            maintenance = maintenance ?? withRunnerInfrastructure(dependencies.maintainHistory);
            return {
                ...completed,
                context: {
                    id: value.id,
                    startedAt: value.startedAt,
                    facts: storage.current().facts ?? completed.preparationFacts
                },
                maintenanceDiagnostics: await maintenance
            };
        },
        id: value.id,
        startedAt: value.startedAt,
        async interrupt(error) {
            try {
                await storage.interrupt(error, placementTrace);
            } finally {
                await releaseRecordedOwner();
            }
        },
        path: filePath,
        retainPlacementTrace(trace) {
            placementTrace = trace;
        },
        async recordFacts(facts, replayPlan) {
            await storage.recordFacts({
                ...storage.current(),
                version: value.version,
                replayPlan,
                replayWitness: value.replayWitness,
                replayProfile: value.replayProfile,
                facts,
                identities: facts.cases.map(function workIdentity(test) {
                    return test.workId;
                })
            });
        },
        async start(coverage) {
            const release = await withRunnerInfrastructure(async function beginRecordedRun() {
                return await dependencies.history.beginRun(value.id, input.request.diagnosticVolume);
            });
            ownership = { release, committedStartedAt: null };
            try {
                await storage.persist({ ...storage.current(), coverage }, 'start');
            } catch (error: unknown) {
                ownership = { release: null, committedStartedAt: null };
                await withRunnerInfrastructure(async function releaseFailedStart() {
                    await release(null);
                });
                throw error;
            }
        }
    };
    return session;
}

export async function interruptRunRecord(record: RunRecordSession, error: unknown): Promise<never> {
    try {
        await record.interrupt(error);
    } catch (recordError: unknown) {
        throw new AggregateError([ error, recordError ], 'Execution and run record persistence failed.', {
            cause: recordError
        });
    }
    throw error;
}
