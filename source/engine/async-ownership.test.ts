import { suite, test } from '@overkill-dev/test';

import type { AssertAssertionFacade } from '../test-backbone/assertion-facade.ts';
import {
    createAsyncControlState,
    registerCleanup,
    runCleanups,
    startInFlight,
    validateInFlightTasks,
    type AsyncControlState
} from '../test-backbone/async-control.ts';

type RecordedRejection = { readonly matcher: unknown; readonly reason: unknown; };
type RejectionRecorder = Pick<AssertAssertionFacade, 'rejects'> & {
    readonly recorded: readonly RecordedRejection[];
};
function createRejectionRecorder(): RejectionRecorder {
    const recorded: RecordedRejection[] = [];
    return {
        recorded,
        async rejects(thunk, matcher) {
            const [ outcome ] = await Promise.allSettled([ thunk() ]);
            recorded.push({ matcher, reason: outcome.status === 'rejected' ? outcome.reason : null });
        }
    };
}

async function settleRecords(state: AsyncControlState): Promise<void> {
    await Promise.all(
        state.inFlightRecords().map(async function (record) {
            return record.settlement;
        })
    );
}
export const testNode = suite('asynchronous task ownership', [
    test('runs registered cleanups once in reverse registration order', async function (scope) {
        const state = createAsyncControlState();
        const calls: number[] = [];
        registerCleanup(state, function () {
            calls.push(1);
        });
        registerCleanup(state, async function () {
            calls.push(2);
        });
        scope.assert.deepEqual(await runCleanups(state), []);
        scope.assert.deepEqual(await runCleanups(state), []);
        scope.assert.deepEqual(calls, [ 2, 1 ]);
        scope.assert.true(state.cleanupStarted());
        return scope.assert.collect();
    }),
    test('continues cleanup after failures and preserves original errors', async function (scope) {
        const state = createAsyncControlState();
        const failure = new Error('Cleanup failed.');
        const calls: string[] = [];
        registerCleanup(state, function () {
            calls.push('earlier');
        });
        registerCleanup(state, function () {
            throw failure;
        });
        const failures = await runCleanups(state);
        scope.assert.equal(failures[0], failure);
        scope.assert.deepEqual(calls, [ 'earlier' ]);
        return scope.assert.collect();
    }),
    test('rejects new cleanup and task ownership after cleanup starts', function (scope) {
        const state = createAsyncControlState();
        state.startCleanup();
        scope.assert.throws(function () {
            registerCleanup(state, function () {
                return undefined;
            });
        }, { message: 'scope.cleanup() cannot be called after test cleanup has started.' });
        scope.assert.throws(function () {
            startInFlight(state, createRejectionRecorder(), async function () {
                return 42;
            });
        }, { message: 'scope.startInFlight() cannot be called after test cleanup has started.' });
        scope.assert.deepEqual(state.inFlightRecords(), []);
        return scope.assert.collect();
    }),
    test('tracks a successful task until it is awaited', async function (scope) {
        const state = createAsyncControlState();
        const task = startInFlight(state, createRejectionRecorder(), async function () {
            return 42;
        });
        scope.assert.equal(await task.wait(), 42);
        await settleRecords(state);
        scope.assert.deepEqual(validateInFlightTasks(state), []);
        scope.assert.deepEqual(state.inFlightRecords(), []);
        return scope.assert.collect();
    }),
    test('records assertions about task rejections as observation', async function (scope) {
        const state = createAsyncControlState();
        const failure = new Error('Task failed.');
        const matcher = { type: Error, message: 'Task failed.' };
        const assertions = createRejectionRecorder();
        const task = startInFlight(state, assertions, async function () {
            throw failure;
        });
        await task.rejects(matcher);
        await settleRecords(state);
        scope.assert.deepEqual(assertions.recorded, [ { matcher, reason: failure } ]);
        scope.assert.deepEqual(validateInFlightTasks(state), []);
        return scope.assert.collect();
    }),
    test('retains synchronous operation failures through the task promise', async function (scope) {
        const state = createAsyncControlState();
        const failure = new Error('Operation failed.');
        const task = startInFlight(state, createRejectionRecorder(), function () {
            throw failure;
        });
        await scope.assert.rejects(async function () {
            await task.wait();
        }, { message: failure.message });
        await settleRecords(state);
        scope.assert.deepEqual(validateInFlightTasks(state), []);
        return scope.assert.collect();
    }),
    test('reports a settled task which was never observed', async function (scope) {
        const state = createAsyncControlState();
        startInFlight(state, createRejectionRecorder(), async function () {
            return 42;
        });
        await settleRecords(state);
        scope.assert.partialDeepEqual<unknown, unknown>(validateInFlightTasks(state), [ {
            code: 'unobserved-in-flight-task',
            actual: 1
        } ]);
        scope.assert.deepEqual(state.inFlightRecords(), []);
        return scope.assert.collect();
    }),
    test('reports pending tasks and releases the retained ownership records', async function (scope) {
        const state = createAsyncControlState();
        const completion = Promise.withResolvers<number>();
        const task = startInFlight(state, createRejectionRecorder(), async function () {
            return completion.promise;
        });
        scope.assert.partialDeepEqual<unknown, unknown>(validateInFlightTasks(state), [ {
            code: 'pending-in-flight-task',
            actual: 1
        } ]);
        completion.resolve(42);
        scope.assert.equal(await task.wait(), 42);
        scope.assert.deepEqual(state.inFlightRecords(), []);
        return scope.assert.collect();
    })
]);
