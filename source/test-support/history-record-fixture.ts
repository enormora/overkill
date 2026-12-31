import { recordedReplayProfile } from '../run/run-record-input.ts';
import type { HistoryRecord } from '../run/history-record.ts';
import { deterministicCollectedRunPlan } from './deterministic-run-fixtures.ts';
import { defaultMicrotestProfile } from './run-command-factory.ts';

export const historyWork = {
    familyVariant: null,
    case: { file: 'test.ts', params: null, suite: [], title: 'example' },
    runtimes: [],
    workload: null
} as const;

export const historyTimestamp = '2026-10-29T00:00:00.000Z';

export type CompletedHistoryFixture = Extract<HistoryRecord, { readonly status: 'completed'; }> & {
    readonly facts: { readonly implementations: null; };
};

export function historyFacts(
    testFamily: string
): NonNullable<HistoryRecord['facts']> & { readonly implementations: null; } {
    return {
        environment: null,
        benchmarkHost: null,
        benchmarkPlacement: null,
        benchmarkCalibration: null,
        benchmarkNormalization: null,
        execution: { testFamily },
        implementations: null,
        family: null
    };
}

export function completedHistoryRecord(id: string): CompletedHistoryFixture {
    return {
        id,
        kind: 'single',
        origin: null,
        collectionDirectory: null,
        origins: [],
        version: 2,
        detail: 'detailed',
        identities: null,
        versions: null,
        replayPlan: deterministicCollectedRunPlan('test.ts'),
        replayProfile: recordedReplayProfile(
            defaultMicrotestProfile({ execution: { processModel: 'in-process', scheduling: 'serial' } })
        ),
        status: 'completed',
        startedAt: historyTimestamp,
        request: { profile: 'unit', recordForMerge: false },
        execution: { processModel: 'in-process', scheduling: 'serial' },
        facts: historyFacts('microtest'),
        result: {
            storageLimited: false,
            preparationFacts: null,
            baselineReports: [],
            resourceChecks: [],
            resourceVersions: [],
            status: 'passed',
            runnerErrors: [],
            summary: {
                defined: 1,
                discovered: 1,
                planned: 1,
                passed: 1,
                skipped: 0,
                failed: 0,
                crashed: 0,
                processExhausted: 0,
                runtimePolicy: 0,
                inconclusive: 0
            },
            timings: {
                summary: {
                    totalWallTimeMicroseconds: 100,
                    runnerOverheadWallTimeMicroseconds: 0,
                    testExecutionWallTimeMicroseconds: 100
                }
            },
            perTest: [ {
                benchmark: null,
                verdict: 'pass',
                durationMicroseconds: 10,
                workId: historyWork
            } ]
        }
    };
}

export const historyOrigin = {
    project: '99e61600-c4f0-4991-8431-27ae21acd1f3',
    checkout: '027f1ae4-8f00-435f-9823-2b785db6298d',
    projectRoot: '/project',
    worktree: '/project',
    cwd: '/project',
    branch: null,
    revision: null
} as const;
