import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { type TestScope, suite, test } from '@overkill-dev/test';

import { defaultHistoryPolicy } from '../config/history-policy.ts';
import { completedHistoryRecord, historyOrigin, historyTimestamp } from '../test-support/history-record-fixture.ts';
import { createMemoryHistoryStorage } from '../test-support/memory-history-storage.ts';
import type { HistoryStorage } from './history-storage-types.ts';
import { readRequiredCompactHistory, updateCompactHistory } from './history-storage.ts';
import { readDurationProjection } from './history-reader.ts';

const directory = '/project/state';
const context = { directory, policy: defaultHistoryPolicy, now: historyTimestamp, testFamily: 'microtest' };

async function committedStore(): Promise<HistoryStorage> {
    const store = createMemoryHistoryStorage();
    await updateCompactHistory(store, { ...completedHistoryRecord('completed'), origin: historyOrigin }, context);
    return store;
}

const leavePendingCompletion = defineCompositeAssertion({
    name: 'leave pending completion',
    async assert(check, store: HistoryStorage) {
        const record = { ...completedHistoryRecord('pending'), origin: historyOrigin };
        await updateCompactHistory(store, { ...record, status: 'started' }, context);
        const failing = {
            ...store,
            async write(filePath: string, content: string) {
                if (filePath.endsWith('/history/index.json')) {
                    throw new Error('History unavailable');
                }
                await store.write(filePath, content);
            }
        };
        return await check.rejects(async function partialCompletion() {
            await updateCompactHistory(failing, record, context);
        }, { message: 'History unavailable' });
    }
});

export const testNode = suite('history reader', [
    test('required history rejects older indexes without overwriting them', async function (scope: TestScope) {
        const store = await committedStore();
        const indexPath = `${directory}/history/index.json`;
        const current = await store.read(indexPath);
        scope.require.defined(current);
        await store.write(indexPath, current.replace('"version":2', '"version":0'));
        await scope.assert.rejects(async function unsupportedHistory() {
            await readRequiredCompactHistory(store, directory);
        }, { message: 'Unsupported history schema version 0. Run overkill history compact to rebuild it.' });
        scope.assert.equal(await store.read(indexPath), current.replace('"version":2', '"version":0'));
        return scope.assert.collect();
    }),
    test(
        'required selection history rejects missing and corrupt state without rebuilding it',
        async function (scope) {
            const store = createMemoryHistoryStorage();
            await scope.assert.rejects(async function missingHistory() {
                await readRequiredCompactHistory(store, directory);
            }, { message: 'History state is unavailable. Run overkill history compact to repair it.' });
            await store.write(`${directory}/history/index.json`, '{');
            await scope.assert.rejects(async function corruptHistory() {
                await readRequiredCompactHistory(store, directory);
            }, { message: 'History state is unavailable. Run overkill history compact to repair it.' });
            return scope.assert.collect();
        }
    ),
    test(
        'placement reads completed observations and excludes provisional completions',
        async function (scope: TestScope) {
            const store = await committedStore();
            await scope.assert(leavePendingCompletion, store);
            const projection = await readDurationProjection(store, directory, historyOrigin.checkout);
            scope.require.defined(projection);
            scope.assert.equal(projection.entries[0]?.observations.length, 1);
            scope.assert.equal(projection.entries[0]?.observations[0]?.durationMicroseconds, 10);
            return scope.assert.collect();
        }
    ),
    test('duration projection excludes another checkout’s samples for the same work', async function (scope) {
        const store = await committedStore();
        const record = completedHistoryRecord('other-checkout');
        const origin = { ...historyOrigin, checkout: '48106317-5224-4f4d-8d76-3df325905c10' };
        const perTest = record.result.perTest.map(function (outcome) {
            return { ...outcome, durationMicroseconds: 500 };
        });
        await updateCompactHistory(store, { ...record, origin, result: { ...record.result, perTest } }, context);
        const projection = await readDurationProjection(store, directory, historyOrigin.checkout);
        const samples = projection?.entries.flatMap(function (entry) {
            return entry.observations.map(function (sample) {
                return sample.durationMicroseconds;
            });
        });
        scope.assert.deepEqual(samples ?? [], [ 10 ]);
        return scope.assert.collect();
    }),
    test('a checkout without a partition has no scheduling projection', async function (scope) {
        const store = await committedStore();
        const otherCheckout = '48106317-5224-4f4d-8d76-3df325905c10';
        scope.assert.equal(await readDurationProjection(store, directory, otherCheckout), null);
        return scope.assert.collect();
    }),
    test('a checkout without an identity cannot read durations', async function (scope) {
        const store = await committedStore();
        scope.assert.equal(await readDurationProjection(store, directory, null), null);
        return scope.assert.collect();
    }),
    test('missing aggregate history is cold and corrupt history requires repair', async function (scope) {
        const store = await committedStore();
        const missing = {
            ...store,
            async read(filePath: string) {
                return filePath.endsWith('/history/index.json') ? null : await store.read(filePath);
            }
        };
        scope.assert.equal(await readDurationProjection(missing, directory, historyOrigin.checkout), null);
        await store.write(`${directory}/history/index.json`, '{');
        await scope.assert.rejects(async function corruptLedger() {
            await readDurationProjection(store, directory, historyOrigin.checkout);
        }, { message: 'History state is unavailable. Run overkill history compact to repair it.' });
        return scope.assert.collect();
    }),
    test('IO failures remain runtime-state errors with a repair hint', async function (scope) {
        const store = {
            ...createMemoryHistoryStorage(),
            async read() {
                throw new Error('Disk unavailable');
            }
        };
        await scope.assert.rejects(async function unreadableState() {
            await readDurationProjection(store, directory, historyOrigin.checkout);
        }, { message: 'History state is unavailable. Run overkill history compact to repair it.' });
        return scope.assert.collect();
    })
]);
