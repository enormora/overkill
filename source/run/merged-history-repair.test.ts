import { suite, test } from '@overkill-dev/test';
import { defaultHistoryPolicy } from '../config/history-policy.ts';
import { completedHistoryRecord, historyOrigin, historyTimestamp } from '../test-support/history-record-fixture.ts';
import { createMemoryHistoryStorage } from '../test-support/memory-history-storage.ts';
import { compactRunRecord } from './compact-run-record.ts';
import { readDurationProjection } from './history-reader.ts';
import { repairHistory } from './history-repair.ts';

const directory = '/project/state';
const repair = { directory, policy: defaultHistoryPolicy, now: historyTimestamp, mode: 'explicit' } as const;

function mixedCheckoutRecord(): unknown {
    const record = completedHistoryRecord('mixed');
    const otherOrigin = { ...historyOrigin, checkout: '48106317-5224-4f4d-8d76-3df325905c10' };
    const metadata = { profile: 'unit', testFamily: 'microtest', ...record.execution, workerLifecycle: null };
    return {
        ...record,
        kind: 'merged',
        origin: null,
        origins: [ historyOrigin, otherOrigin ],
        lineage: [ { id: 'first' }, { id: 'second' } ],
        outcomeSources: [
            { checkout: historyOrigin.checkout, outcomeCount: 1, metadata },
            { checkout: otherOrigin.checkout, outcomeCount: 1, metadata }
        ],
        facts: { ...record.facts, execution: { ...record.facts.execution, ...record.execution, profile: 'unit' } },
        result: {
            ...record.result,
            perTest: [
                ...record.result.perTest,
                ...record.result.perTest.map(function (outcome) {
                    return { ...outcome, durationMicroseconds: 400 };
                })
            ]
        }
    };
}

export const testNode = suite('merged history repair', [
    test('repair reads mixed-checkout duration attribution from the compact merged record', async function (scope) {
        const store = createMemoryHistoryStorage();
        const compact = compactRunRecord(mixedCheckoutRecord());
        await store.write(`${directory}/runs/mixed.json`, JSON.stringify(compact));
        await repairHistory(store, repair);
        const projection = await readDurationProjection(store, directory, historyOrigin.checkout);
        const samples = projection?.entries[0]?.observations.map(function (sample) {
            return sample.durationMicroseconds;
        });
        scope.assert.deepEqual(samples ?? [], [ 10 ]);
        return scope.assert.collect();
    })
]);
