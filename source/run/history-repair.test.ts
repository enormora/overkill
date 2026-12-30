import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { type TestScope, suite, test } from '@overkill-dev/test';

import { defaultHistoryPolicy } from '../config/history-policy.ts';
import {
    completedHistoryRecord,
    historyOrigin,
    historyTimestamp,
    historyWork
} from '../test-support/history-record-fixture.ts';
import { createMemoryHistoryStorage } from '../test-support/memory-history-storage.ts';

import type { HistoryStorage } from './history-storage-types.ts';
import { readCompactHistory, updateCompactHistory } from './history-storage.ts';
import { repairHistory } from './history-repair.ts';

const directory = '/project/state';
const context = { directory, policy: defaultHistoryPolicy, now: historyTimestamp, testFamily: 'microtest' };
const repair = { ...context, mode: 'explicit' as const };

const assertPrunedHistory = defineCompositeAssertion({
    name: 'pruned history',
    async assert(check, store: HistoryStorage) {
        const index = await readCompactHistory(store, directory);
        if (index === null) {
            return check.defined(index);
        }
        const summary = index.summaries[0];
        if (summary === undefined) {
            return check.defined(summary);
        }
        return check.group([
            check.equal(summary.id, 'pruned'),
            check.equal(summary.replayable, false),
            check.equal(index.checkouts[0]?.cases[0]?.counters.passed, 1)
        ]);
    }
});

async function writeMergeHistoryRecords(store: HistoryStorage): Promise<void> {
    const legacy = completedHistoryRecord('legacy');
    const shard = completedHistoryRecord('shard');
    const mergeRequest = { ...shard.request, recordForMerge: true };
    await store.write(
        `${directory}/runs/legacy.json`,
        JSON.stringify({
            ...legacy,
            request: { profile: legacy.request.profile }
        })
    );
    await store.write(`${directory}/runs/shard.json`, JSON.stringify({ ...shard, request: mergeRequest }));
    await store.write(
        `${directory}/runs/interrupted.json`,
        JSON.stringify({
            ...shard,
            id: 'interrupted',
            request: mergeRequest,
            status: 'interrupted',
            facts: null,
            result: null
        })
    );
}

async function legacyHistoryStore(): Promise<HistoryStorage> {
    const store = createMemoryHistoryStorage();
    const record = { ...completedHistoryRecord('known'), origin: historyOrigin };
    await store.write(`${directory}/runs/known.json`, JSON.stringify(record));
    await store.write(
        `${directory}/history/index.json`,
        JSON.stringify({
            version: 1,
            updatedAt: historyTimestamp,
            summaries: [],
            receipts: [ { id: record.id, startedAt: historyTimestamp, state: 'completed' } ],
            durations: { updatedAt: historyTimestamp, entries: [] },
            cases: [ {
                identity: historyWork.case,
                observations: [ { runId: record.id, observedAt: historyTimestamp, status: 'passed' } ],
                counters: { passed: 3, failed: 1, skipped: 0, inconclusive: 0 }
            } ]
        })
    );
    return store;
}

export const testNode = suite('history schema compatibility', [
    test('repair attributes legacy observations once and preserves unattributed counters', async function (scope) {
        const store = await legacyHistoryStore();
        await repairHistory(store, repair);
        await repairHistory(store, repair);
        const index = await readCompactHistory(store, directory);
        const counters = Object.fromEntries((index?.checkouts ?? []).map(function (history) {
            return [ history.checkout ?? 'unknown', history.cases[0]?.counters ];
        }));
        scope.assert.deepEqual(counters, {
            [historyOrigin.checkout]: { passed: 1, failed: 0, skipped: 0, inconclusive: 0 },
            unknown: { passed: 2, failed: 1, skipped: 0, inconclusive: 0 }
        });
        return scope.assert.collect();
    }),
    test(
        'repair preserves summaries and counters after detailed records are pruned',
        async function (scope) {
            const store = createMemoryHistoryStorage();
            await updateCompactHistory(store, completedHistoryRecord('pruned'), context);
            await repairHistory(store, repair);
            await scope.assert(assertPrunedHistory, store);
            return scope.assert.collect();
        }
    ),
    test('future schemas cannot be overwritten even by explicit repair', async function (scope) {
        const store = createMemoryHistoryStorage();
        const source = JSON.stringify({ version: 99 });
        await store.write(`${directory}/history/index.json`, source);
        await scope.assert.rejects(async function unsupportedFuture() {
            await repairHistory(store, repair);
        }, { name: 'UnsupportedHistoryVersionError' });
        scope.assert.equal(await store.read(`${directory}/history/index.json`), source);
        return scope.assert.collect();
    }),
    test('repair skips merge inputs and ingests records without merge intent', async function (scope: TestScope) {
        const store = createMemoryHistoryStorage();
        await writeMergeHistoryRecords(store);
        const repaired = await repairHistory(store, repair);
        const index = await readCompactHistory(store, directory);
        scope.require.defined(index);
        const [ partition ] = index.checkouts;
        scope.require.defined(partition);
        scope.assert.deepEqual(
            {
                rebuilt: repaired.rebuiltRunCount,
                dataLoss: repaired.dataLoss,
                summaries: index.summaries.length,
                runId: index.summaries[0]?.id,
                passes: partition.cases[0]?.counters.passed,
                receipts: index.receipts.length,
                durations: partition.durations.entries[0]?.count
            },
            { rebuilt: 1, dataLoss: false, summaries: 1, runId: 'legacy', passes: 1, receipts: 1, durations: 1 }
        );
        return scope.assert.collect();
    }),
    test('ingestion rejects older schemas without overwriting them', async function (scope: TestScope) {
        const store = createMemoryHistoryStorage();
        await updateCompactHistory(store, completedHistoryRecord('old'), context);
        const index = await readCompactHistory(store, directory);
        scope.require.defined(index);
        await store.write(`${directory}/history/index.json`, JSON.stringify({ ...index, version: 0 }));
        await scope.assert.rejects(async function unsupportedIndex() {
            await updateCompactHistory(store, { ...completedHistoryRecord('new'), status: 'started' }, context);
        }, { message: 'Unsupported history schema version 0. Run overkill history compact to rebuild it.' });
        scope.assert.equal(
            await store.read(`${directory}/history/index.json`),
            JSON.stringify({
                ...index,
                version: 0
            })
        );
        return scope.assert.collect();
    }),
    test(
        'repair restores duration observations from retained runs without double counting',
        async function (scope) {
            const store = createMemoryHistoryStorage();
            await store.write(`${directory}/runs/old.json`, JSON.stringify(completedHistoryRecord('old')));
            await repairHistory(store, repair);
            await repairHistory(store, repair);
            const index = await readCompactHistory(store, directory);
            const entry = index?.checkouts[0]?.durations.entries[0];
            const retained = entry === undefined ? [] : [ entry.count, entry.observations.length ];
            scope.assert.deepEqual(retained, [ 1, 1 ]);
            return scope.assert.collect();
        }
    )
]);
