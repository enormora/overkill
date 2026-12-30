import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createCaseId, createDefaultWorkId, type WorkId } from '../test-backbone/identity.ts';
import type { RunRecordHeader } from '../run-record-header.ts';
import { recordedRunResult } from '../run/run-record-result.ts';
import type { MergeRunFacts, ResolvedRuntime, RunRecordResult, RunRecordVersions } from '../run/run-record-types.ts';
import { mergeRecordFixture } from './merge-record-fixture.ts';
import { runResultFactory, type RunResultOverrides } from './run-result-factory.ts';

function work(title: string): WorkId {
    return createDefaultWorkId(createCaseId('missing-test.ts', [], title, null));
}

const regression = work('regression');
const recovery = work('recovery');
const skipped = work('skipped');
const inconclusive = work('inconclusive');
const unfinished = work('unfinished');
const unchanged = work('unchanged');
const failedVariant = { ...unchanged, familyVariant: { family: 'type-test', key: '5.9' } };
const passingVariant = { ...unchanged, familyVariant: { family: 'type-test', key: '6.0' } };
const runtimeVariant = {
    ...unchanged,
    runtimes: [ { name: 'node', variantId: null, bodyTarget: null, dimensions: { version: '26' }, scenarios: {} } ]
};
const workloadVariant = { ...unchanged, workload: { name: 'large', params: { count: '100' } } };
const beforeObservations = [
    { workId: regression, outcome: { kind: 'pass' } },
    { workId: recovery, outcome: { kind: 'fail' } },
    { workId: skipped, outcome: { kind: 'fail' } },
    { workId: inconclusive, outcome: { kind: 'skip' } },
    { workId: unfinished, outcome: { kind: 'pass' } },
    { workId: unchanged, outcome: { kind: 'pass' } },
    { workId: failedVariant, outcome: { kind: 'fail' } },
    { workId: runtimeVariant, outcome: { kind: 'fail' } }
] as const;
const afterObservations = [
    { workId: regression, outcome: { kind: 'fail' } },
    { workId: recovery, outcome: { kind: 'pass' } },
    { workId: skipped, outcome: { kind: 'skip' } },
    { workId: inconclusive, outcome: { kind: 'inconclusive' } },
    { workId: unchanged, outcome: { kind: 'pass' } },
    { workId: passingVariant, outcome: { kind: 'pass' } },
    { workId: workloadVariant, outcome: { kind: 'pass' } }
] as const;

type RetainedRecord = {
    readonly id: string;
    readonly kind: 'single';
    readonly detail: 'detailed';
    readonly version: RunRecordHeader<'single'>['version'];
    readonly startedAt: string;
    readonly status: 'completed' | 'interrupted';
    readonly facts: MergeRunFacts;
    readonly identities: readonly WorkId[];
    readonly runtime: ResolvedRuntime | null;
    readonly versions: RunRecordVersions;
    readonly result: RunRecordResult;
};

function recordedFixture(id: string, observations: NonNullable<RunResultOverrides['perTest']>): RetainedRecord {
    const record = mergeRecordFixture(id, 1, 0);
    return {
        ...record,
        startedAt: '2026-01-01T00:00:00.000Z',
        identities: observations.map(function identity(entry) {
            if (entry.workId === undefined) {
                throw new Error('Missing fixture work identity.');
            }
            return entry.workId;
        }),
        result: recordedRunResult(runResultFactory.build({ perTest: observations }))
    };
}

export function recordsWithRetry(): readonly [RetainedRecord, RetainedRecord] {
    const before = recordedFixture('before', beforeObservations);
    const after = recordedFixture('after', afterObservations);
    const selectedIdentities = [ ...before.identities, passingVariant, workloadVariant ];
    const failedAttempt = before
        .result
        .perTest
        .find(function retried(entry) {
            return entry.workId.case.title === recovery.case.title;
        })
        ?.attempts[0];
    if (failedAttempt === undefined) {
        throw new Error('Missing retry fixture.');
    }
    const afterTests = after.result.perTest.map(function retainRetry(entry): RunRecordResult['perTest'][number] {
        if (entry.workId.case.title !== recovery.case.title) {
            return entry;
        }
        const final = entry.attempts[0];
        return { ...entry, attempts: [ failedAttempt, { ...final, attempt: { index: 1 } } ] };
    });
    return [
        {
            ...before,
            facts: { ...before.facts, reproducibility: { ...before.facts.reproducibility, selectedIdentities } }
        },
        {
            ...after,
            status: 'interrupted',
            identities: [ ...after.identities, unfinished ],
            facts: {
                ...after.facts,
                reproducibility: {
                    ...after.facts.reproducibility,
                    seed: '99',
                    selectedIdentities: selectedIdentities.toReversed()
                }
            },
            result: { ...after.result, perTest: afterTests }
        }
    ];
}

export const comparisonWork = {
    regression,
    recovery,
    unfinished,
    failedVariant,
    passingVariant,
    runtimeVariant,
    workloadVariant
};

type ComparisonFixture = {
    readonly runtimeStateDir: string;
    readonly runs: string;
    readonly writeRecord: (id: string, record: unknown) => Promise<void>;
    readonly before: RetainedRecord;
    readonly after: RetainedRecord;
};

export async function retainComparisonRuns(cwd: string): Promise<ComparisonFixture> {
    const runtimeStateDir = join(cwd, '.overkill');
    const runs = join(runtimeStateDir, 'runs');
    const [ before, after ] = recordsWithRetry();
    async function writeRecord(id: string, record: unknown): Promise<void> {
        await writeFile(join(runs, `${id}.json`), JSON.stringify(record));
    }
    await mkdir(runs, { recursive: true });
    await writeRecord('before', before);
    await writeRecord('after', after);
    return { runtimeStateDir, runs, before, after, writeRecord };
}
