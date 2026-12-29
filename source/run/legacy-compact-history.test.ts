import { suite, table, test } from '@overkill-dev/test';
import { historyOrigin, historyTimestamp, historyWork } from '../test-support/history-record-fixture.ts';
import { createMemoryHistoryStorage } from '../test-support/memory-history-storage.ts';
import type { LegacyCompactHistory } from './compact-history-schema.ts';
import { readDurationProjection } from './history-reader.ts';
import { decodeHistoryIndex } from './history-storage.ts';

const directory = '/project/state';
const caseRun = 'case-run';
const workRun = 'work-run';
const oldRun = 'old-run';
const otherOrigin = { ...historyOrigin, checkout: '48106317-5224-4f4d-8d76-3df325905c10' };
const sample = {
    observedAt: historyTimestamp,
    durationMicroseconds: 10,
    metadata: {
        processModel: 'in-process',
        profile: 'unit',
        scheduling: 'serial',
        testFamily: 'microtest',
        workerLifecycle: null
    }
} as const;

const summary = {
    id: caseRun,
    startedAt: historyTimestamp,
    profile: 'unit',
    testFamily: 'microtest',
    status: 'failed',
    durationMicroseconds: 10,
    origins: [ historyOrigin ],
    replayable: true
} as const;

const caseEntry = {
    identity: historyWork.case,
    observations: [ { runId: caseRun, observedAt: historyTimestamp, status: 'failed' } ],
    counters: { failed: 1, passed: 0, skipped: 0, inconclusive: 0 }
} as const;

const durationEntry = {
    work: historyWork,
    lastObservedAt: null,
    observations: [
        { runId: workRun, value: sample },
        { runId: null, value: { ...sample, durationMicroseconds: 40 } },
        { runId: oldRun, value: { ...sample, durationMicroseconds: 80 } }
    ],
    familyVerdicts: [ { runId: workRun, observedAt: historyTimestamp, status: 'failed' } ],
    count: 3,
    totalDurationMicroseconds: 130
} as const;

const legacy: LegacyCompactHistory = {
    version: 1,
    updatedAt: historyTimestamp,
    summaries: [
        summary,
        { ...summary, id: workRun, origins: [ otherOrigin ] },
        { ...summary, id: oldRun, replayable: false }
    ],
    receipts: [ { id: workRun, startedAt: historyTimestamp, state: 'completed' } ],
    cases: [ caseEntry ],
    durations: { updatedAt: historyTimestamp, entries: [ durationEntry ] }
};

export const testNode = suite('legacy compact history upgrade', [
    test(
        'projects attributable durations and leaves older unverified samples out of scheduling',
        async function (scope) {
            const store = createMemoryHistoryStorage();
            await store.write(`${directory}/history/index.json`, JSON.stringify(legacy));
            const history = await readDurationProjection(store, directory, otherOrigin.checkout);
            const durations = history?.entries[0]?.observations.map(function (observation) {
                return observation.durationMicroseconds;
            });
            scope.assert.deepEqual(durations ?? [], [ 10 ]);
            return scope.assert.collect();
        }
    ),
    test('preserves counters and samples for unknown origins after attribution', function (scope) {
        const upgraded = decodeHistoryIndex(JSON.stringify({
            ...legacy,
            cases: [ { ...caseEntry, counters: { ...caseEntry.counters, passed: 2 } } ]
        }));
        const unknown = upgraded.checkouts.find(function (history) {
            return history.checkout === null;
        });
        scope.assert.deepEqual(
            [ unknown?.cases[0]?.counters.passed, unknown?.durations.entries[0]?.totalDurationMicroseconds ],
            [ 2, 120 ]
        );
        return scope.assert.collect();
    }),
    test('removes the unknown partition when every observation was attributed', function (scope) {
        const upgraded = decodeHistoryIndex(JSON.stringify({
            ...legacy,
            durations: { ...legacy.durations, entries: [] }
        }));
        scope.assert.deepEqual(
            upgraded.checkouts.map(function (history) {
                return history.checkout;
            }),
            [ historyOrigin.checkout ]
        );
        return scope.assert.collect();
    }),
    test('retains a checkout’s variant verdict when no duration was recorded', function (scope) {
        const verdictOnly = { ...durationEntry, observations: [], count: 0, totalDurationMicroseconds: 0 };
        const upgraded = decodeHistoryIndex(JSON.stringify({
            ...legacy,
            durations: { ...legacy.durations, entries: [ verdictOnly ] }
        }));
        const checkout = upgraded.checkouts.find(function (history) {
            return history.checkout === otherOrigin.checkout;
        });
        scope.assert.deepEqual(checkout?.durations.entries[0]?.familyVerdicts ?? [], durationEntry.familyVerdicts);
        return scope.assert.collect();
    }),
    test('keeps older case counters after all their timeline entries are gone', function (scope) {
        const counterOnly = { ...caseEntry, observations: [] };
        const upgraded = decodeHistoryIndex(JSON.stringify({ ...legacy, cases: [ counterOnly ] }));
        const unknown = upgraded.checkouts.find(function (history) {
            return history.checkout === null;
        });
        scope.assert.equal(unknown?.cases[0]?.counters.failed, 1);
        return scope.assert.collect();
    }),
    table({
        title: 'rejects inconsistent counters in older indexes',
        cases: [
            {
                title: 'case counters',
                index: { ...legacy, cases: [ { ...caseEntry, counters: { ...caseEntry.counters, failed: 0 } } ] }
            },
            {
                title: 'duration count',
                index: { ...legacy, durations: { ...legacy.durations, entries: [ { ...durationEntry, count: 0 } ] } }
            },
            {
                title: 'duration total',
                index: {
                    ...legacy,
                    durations: { ...legacy.durations, entries: [ { ...durationEntry, totalDurationMicroseconds: 1 } ] }
                }
            }
        ],
        caseTitle(example) {
            return example.title;
        },
        test(scope) {
            scope.assert.throws(function () {
                decodeHistoryIndex(JSON.stringify(scope.parameters.index));
            }, { message: 'Compact history index is corrupt. Run overkill history compact to repair it.' });
            return scope.assert.collect();
        }
    })
]);
