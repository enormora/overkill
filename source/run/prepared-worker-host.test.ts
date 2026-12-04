import { createDeterministicClock } from '@enormora/clock';
import { suite, test } from '@overkill-dev/test';

import { createFakeHostChild } from '../test-support/fake-worker-pool-host-process.ts';

import { startPreparedWorkerHost, withPreparedWorkerHost, type HostedWorkerStarter } from './prepared-worker-host.ts';
import type { WorkerPoolHostProcessStartOptions } from './run-orchestrator-dependencies.ts';
import type { SupervisedChildProcess } from './supervised-child-process.ts';

type HostStarts = {
    readonly starter: HostedWorkerStarter;
    readonly started: readonly SupervisedChildProcess[];
    readonly stopped: readonly SupervisedChildProcess[];
};

function observeHostStarts(nodeArguments: readonly string[]): HostStarts {
    const started: SupervisedChildProcess[] = [];
    const stopped: SupervisedChildProcess[] = [];
    const options: WorkerPoolHostProcessStartOptions = {
        cwd: process.cwd(),
        environmentVariables: {},
        nodeArguments,
        testFamily: 'integration'
    };
    const starter = {
        clock: createDeterministicClock({ initialUnixEpochMicroseconds: 0n }),
        options,
        start() {
            const transport = createFakeHostChild();
            const child: SupervisedChildProcess = {
                ...transport,
                kill() {
                    stopped.push(child);
                    transport.emitExit();
                    return true;
                }
            };
            started.push(child);
            return child;
        }
    };
    return { starter, started, stopped };
}

export const testNode = suite('prepared worker hosts', [
    test('hands a prepared host to the next matching lane', async function (scope) {
        const { starter, started, stopped } = observeHostStarts([ '--no-warnings' ]);
        await withPreparedWorkerHost(true, async function runTwoLanes() {
            const collection = startPreparedWorkerHost(starter);
            scope.assert.equal(started.length, 2);
            const execution = startPreparedWorkerHost(starter);
            scope.assert.equal(collection, started[0]);
            scope.assert.equal(execution, started[1]);
        });
        scope.assert.equal(stopped.length, 0);
        return scope.assert.collect();
    }),
    test('discards a prepared host when the next lane has different options', async function (scope) {
        const { starter, started, stopped } = observeHostStarts([]);
        const execution = await withPreparedWorkerHost(true, async function runDifferentLane() {
            startPreparedWorkerHost(starter);
            return startPreparedWorkerHost({
                ...starter,
                options: { ...starter.options, nodeArguments: [ '--no-warnings' ] }
            });
        });
        scope.assert.equal(started.length, 3);
        scope.assert.equal(execution, started[2]);
        scope.assert.deepEqual(stopped, [ started[1] ]);
        return scope.assert.collect();
    }),
    test('releases the unclaimed host after collection fails', async function (scope) {
        const { starter, started, stopped } = observeHostStarts([]);
        const failure = new Error('test collection failed');
        await scope.assert.rejects(async function runFailedCollection() {
            return await withPreparedWorkerHost(true, async function failingCollection() {
                startPreparedWorkerHost(starter);
                throw failure;
            });
        }, { exact: failure });
        scope.assert.equal(started.length, 2);
        scope.assert.equal(stopped[0], started[1]);
        return scope.assert.collect();
    }),
    test('starts only the requested host when Node arguments require the normal path', async function (scope) {
        const { starter, started, stopped } = observeHostStarts([ '--inspect-brk' ]);
        const host = await withPreparedWorkerHost(true, async function runSingleLane() {
            return startPreparedWorkerHost(starter);
        });
        scope.assert.deepEqual(started, [ host ]);
        scope.assert.equal(stopped.length, 0);
        return scope.assert.collect();
    })
]);
