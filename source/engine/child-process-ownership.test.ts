import { createDeterministicClock } from '@enormora/clock';
import { suite, table, test } from '@overkill-dev/test';
import { simulateChildProcesses } from '../test-support/started-child-process.ts';
import { withRunnerInfrastructure } from '../execution-ownership.ts';
import {
    ownChildProcesses,
    recordStartedChildProcess,
    releaseChildProcesses,
    terminateLeftoverChildProcesses
} from './child-process-ownership.ts';

async function withinAttempt<Value>(operation: () => Promise<Value>): Promise<Value> {
    const { value } = await ownChildProcesses(operation);
    return value;
}

export const testNode = suite('child process ownership', [
    table({
        title: 'reports whether a leftover was terminated when it',
        cases: [
            { response: 'exits', terminated: true },
            { response: 'fails', terminated: false }
        ] as const,
        caseTitle({ response }) {
            return response;
        },
        async test(scope) {
            const processes = simulateChildProcesses();
            const leftovers = await withinAttempt(async function leaveChild() {
                recordStartedChildProcess(processes.start('node server.js', scope.parameters.response));
                return await terminateLeftoverChildProcesses({
                    readActiveResourceTypes: processes.readActiveResourceTypes,
                    wallClock: createDeterministicClock({ initialUnixEpochMicroseconds: 0n })
                });
            });
            scope.assert.deepEqual(leftovers, [
                { command: 'node server.js', pid: 100, terminated: scope.parameters.terminated }
            ]);
            return scope.assert.collect();
        }
    }),
    test('gives up on a child that ignores termination for one second', async function (scope) {
        const processes = simulateChildProcesses();
        const wallClock = createDeterministicClock({ initialUnixEpochMicroseconds: 0n });
        const leftovers = await withinAttempt(async function leaveChild() {
            recordStartedChildProcess(processes.start('stuck', 'ignores'));
            const termination = terminateLeftoverChildProcesses({
                readActiveResourceTypes: processes.readActiveResourceTypes,
                wallClock
            });
            wallClock.advanceByMilliseconds(1000);
            return await termination;
        });
        scope.assert.equal(leftovers[0]?.terminated, false);
        return scope.assert.collect();
    }),
    test('leaves a detached child running', async function (scope) {
        const processes = simulateChildProcesses();
        const child = processes.start('build service', 'exits');
        child.unref();
        const leftovers = await withinAttempt(async function leaveChild() {
            recordStartedChildProcess(child);
            return await terminateLeftoverChildProcesses({
                readActiveResourceTypes: processes.readActiveResourceTypes,
                wallClock: createDeterministicClock({ initialUnixEpochMicroseconds: 0n })
            });
        });
        scope.assert.deepEqual(leftovers, []);
        scope.assert.equal(child.signalCode, null);
        return scope.assert.collect();
    }),
    test('does not blame a test for a child the runner started', async function (scope) {
        const processes = simulateChildProcesses();
        const leftovers = await withinAttempt(async function startRunnerChild() {
            withRunnerInfrastructure(function startCompiler() {
                recordStartedChildProcess(processes.start('compiler', 'exits'));
            });
            return await terminateLeftoverChildProcesses({
                readActiveResourceTypes: processes.readActiveResourceTypes,
                wallClock: createDeterministicClock({ initialUnixEpochMicroseconds: 0n })
            });
        });
        scope.assert.deepEqual(leftovers, []);
        return scope.assert.collect();
    }),
    test('does not blame a test for the child of another test', async function (scope) {
        const processes = simulateChildProcesses();
        const started = Promise.withResolvers<undefined>();
        const checked = Promise.withResolvers<undefined>();
        const sibling = withinAttempt(async function keepChild() {
            recordStartedChildProcess(processes.start('sibling', 'exits'));
            started.resolve(undefined);
            await checked.promise;
        });
        await started.promise;
        const leftovers = await withinAttempt(async function checkOwnChildren() {
            return await terminateLeftoverChildProcesses({
                readActiveResourceTypes: processes.readActiveResourceTypes,
                wallClock: createDeterministicClock({ initialUnixEpochMicroseconds: 0n })
            });
        });
        checked.resolve(undefined);
        await sibling;
        scope.assert.deepEqual(leftovers, []);
        return scope.assert.collect();
    }),
    test('leaves the child of a resource to the test that releases it', async function (scope) {
        const processes = simulateChildProcesses();
        const dependencies = {
            readActiveResourceTypes: processes.readActiveResourceTypes,
            wallClock: createDeterministicClock({ initialUnixEpochMicroseconds: 0n })
        };
        const observed = await withinAttempt(async function useResource() {
            const owner = await ownChildProcesses(async function acquire() {
                recordStartedChildProcess(processes.start('server', 'exits'));
            });
            const beforeRelease = await terminateLeftoverChildProcesses(dependencies);
            releaseChildProcesses(owner);
            const afterRelease = await terminateLeftoverChildProcesses(dependencies);
            return { beforeRelease, afterRelease };
        });
        scope.assert.deepEqual(observed, {
            beforeRelease: [],
            afterRelease: [ { command: 'server', pid: 100, terminated: true } ]
        });
        return scope.assert.collect();
    }),
    test('blames the test for the child of a resource that failed to start', async function (scope) {
        const processes = simulateChildProcesses();
        const leftovers = await withinAttempt(async function failAcquisition() {
            await scope.assert.rejects(async function acquireFailingResource() {
                await ownChildProcesses(async function acquire() {
                    recordStartedChildProcess(processes.start('server', 'exits'));
                    throw new Error('startup failed');
                });
            }, { message: 'startup failed' });
            return await terminateLeftoverChildProcesses({
                readActiveResourceTypes: processes.readActiveResourceTypes,
                wallClock: createDeterministicClock({ initialUnixEpochMicroseconds: 0n })
            });
        });
        scope.assert.equal(leftovers.length, 1);
        return scope.assert.collect();
    })
]);
