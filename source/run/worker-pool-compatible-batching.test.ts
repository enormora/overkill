import { test } from '@overkill-dev/test';

import { createStoredValue } from '../stored-value.ts';
import { placementPlan } from '../test-support/worker-pool-placement-validation-fixture.ts';
import { compatibleBatchLeaseParts } from './worker-pool-compatible-batching.ts';
import { createWorkUnitQueue } from './worker-pool-dispatch-state.ts';
import { originalQueueItem, compareQueuePriority, type QueuedWorkUnit } from './worker-pool-pending-splitting.ts';

function queueMixedEnvelopes(): readonly QueuedWorkUnit[] {
    const [ unit ] = placementPlan().units;
    if (unit === undefined) {
        throw new Error('Expected a work unit.');
    }
    return [ 'one', 'two', 'three', 'four', 'five', 'six', 'seven' ].map(function queue(key, index) {
        return originalQueueItem({
            ...unit,
            id: { ...unit.id, key },
            scheduling: index < 5 ? 'concurrent' : 'serial',
            workerLifecycle: 'reuse'
        }, index);
    });
}

export const testNode = test('batches only eligible work with the same execution envelope', function (scope) {
    const queued = queueMixedEnvelopes();
    const [ first ] = queued;
    if (first === undefined) {
        throw new Error('Expected a pending unit.');
    }
    const state = { batchId: createStoredValue(0), pendingUnits: createWorkUnitQueue(queued) };
    const batch = compatibleBatchLeaseParts(state, first, {
        comparePriority(left, right) {
            return compareQueuePriority(left.priority, right.priority);
        },
        compatibleLaneCount() {
            return 2;
        },
        laneCanLease(candidate) {
            return candidate.unit.id.key !== 'two';
        },
        reserve() {
            return { faultDomains: [], hardKeys: [] };
        }
    });

    scope.assert.deepEqual(
        batch.members.map(function key(member) {
            return member.unit.id.key;
        }),
        [ 'one', 'three' ]
    );
    return scope.assert.collect();
});
