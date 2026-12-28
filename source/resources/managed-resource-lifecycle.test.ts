import { suite, test } from '@overkill-dev/test';
import { installNodePlatform } from '../platform/install-node-platform.ts';
import {
    activeManagedLifecycle,
    runWithManagedLifecycle,
    type ManagedResourceLifecycle
} from './managed-resource-lifecycle.ts';

installNodePlatform();

const lifecycle: ManagedResourceLifecycle = {
    async acquireComposedResources() {
        throw new Error('This lifecycle acquires nothing.');
    }
};

export const testNode = suite('Managed resource lifecycle', [
    test('is inactive outside a managed run', function (scope) {
        scope.assert.equal(activeManagedLifecycle(), null);
        return scope.assert.collect();
    }),
    test('stays active across asynchronous work of a managed run', async function (scope) {
        const active = await runWithManagedLifecycle(lifecycle, async function readAfterTurn() {
            await scope.yieldToNextTurn();
            return activeManagedLifecycle();
        });
        scope.assert.equal(active, lifecycle);
        return scope.assert.collect();
    }),
    test('is suspended only for work without a managed owner', async function (scope) {
        const observed: (ManagedResourceLifecycle | null)[] = [];
        await runWithManagedLifecycle(lifecycle, async function suspendLifecycle() {
            await runWithManagedLifecycle(null, async function readSuspended() {
                observed.push(activeManagedLifecycle());
            });
            observed.push(activeManagedLifecycle());
        });
        scope.assert.deepEqual(observed, [ null, lifecycle ]);
        return scope.assert.collect();
    })
]);
