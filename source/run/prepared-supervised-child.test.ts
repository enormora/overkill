import { suite, test } from '@overkill-dev/test';

import { createFakeHostChild } from '../test-support/fake-worker-pool-host-process.ts';
import { defaultMicrotestProfile, defaultRunConfig, defaultRunRequest } from '../test-support/run-command-factory.ts';
import { fakeWorkerPoolRuntimeDependencies } from '../test-support/worker-pool-runtime-fixtures.ts';
import { withPreparedRunInput } from './prepared-run.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';
import type { SupervisedChildProcess, SupervisedChildProcessStarter } from './supervised-child-process.ts';

const request = defaultRunRequest();
const command = {
    config: defaultRunConfig(),
    cwd: process.cwd(),
    engine: { kind: 'default' },
    request
} as const;
const source = { kind: 'configured-files' } as const;
const options: Parameters<SupervisedChildProcessStarter>[0] = {
    capabilityRestrictions: request.capabilityRestrictions,
    coverage: null,
    cwd: command.cwd,
    environmentVariables: {},
    testFamily: 'microtest'
};

type ChildStarts = {
    readonly dependencies: RunOrchestratorDependencies;
    readonly started: readonly SupervisedChildProcess[];
    readonly stopped: readonly SupervisedChildProcess[];
};

function observeChildStarts(failFirstStart: boolean): ChildStarts {
    const started: SupervisedChildProcess[] = [];
    const stopped: SupervisedChildProcess[] = [];
    let attempts = 0;
    const dependencies = {
        ...fakeWorkerPoolRuntimeDependencies(),
        async startSupervisedChild() {
            attempts += 1;
            if (failFirstStart && attempts === 1) {
                throw new Error('test launch failed');
            }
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
    return { dependencies, started, stopped };
}

export const testNode = suite('prepared supervised child', [
    test('reuses the child started when the profile was selected', async function (scope) {
        const { dependencies, started, stopped } = observeChildStarts(false);
        const child = await withPreparedRunInput(
            { command, namespace: 'test', signal: null },
            dependencies,
            source,
            async function startRun(observePolicy, execution) {
                observePolicy?.(defaultMicrotestProfile(), request);
                scope.assert.equal(started.length, 1);
                return await execution.startSupervisedChild(options);
            }
        );
        scope.assert.deepEqual(started, [ child ]);
        scope.assert.deepEqual(stopped, []);
        return scope.assert.collect();
    }),
    test('closes the prepared child and starts a replacement when launch options change', async function (scope) {
        const { dependencies, started, stopped } = observeChildStarts(false);
        const child = await withPreparedRunInput(
            { command, namespace: 'test', signal: null },
            dependencies,
            source,
            async function startRun(observePolicy, execution) {
                observePolicy?.(defaultMicrotestProfile(), request);
                return await execution.startSupervisedChild({
                    ...options,
                    environmentVariables: { FIXTURE: 'changed' }
                });
            }
        );
        scope.assert.deepEqual(started, [ stopped[0], child ]);
        scope.assert.equal(stopped.length, 1);
        return scope.assert.collect();
    }),
    test('closes the unused child when discovery fails', async function (scope) {
        const { dependencies, started, stopped } = observeChildStarts(false);
        const failure = new Error('test discovery failed');
        await scope.assert.rejects(async function runFailedDiscovery() {
            return await withPreparedRunInput(
                { command, namespace: 'test', signal: null },
                dependencies,
                source,
                async function failDiscovery(observePolicy) {
                    observePolicy?.(defaultMicrotestProfile(), request);
                    throw failure;
                }
            );
        }, { exact: failure });
        scope.assert.equal(started.length, 1);
        scope.assert.deepEqual(stopped, started);
        return scope.assert.collect();
    }),
    test('retries a failed early launch through the normal starter', async function (scope) {
        const { dependencies, started, stopped } = observeChildStarts(true);
        const child = await withPreparedRunInput(
            { command, namespace: 'test', signal: null },
            dependencies,
            source,
            async function startRun(observePolicy, execution) {
                observePolicy?.(defaultMicrotestProfile(), request);
                return await execution.startSupervisedChild(options);
            }
        );
        scope.assert.deepEqual(started, [ child ]);
        scope.assert.deepEqual(stopped, []);
        return scope.assert.collect();
    }),
    test('skips early launch when the run was cancelled before discovery', async function (scope) {
        const { dependencies, started } = observeChildStarts(false);
        await withPreparedRunInput(
            { command, namespace: 'test', signal: AbortSignal.abort() },
            dependencies,
            source,
            async function cancelRun(observePolicy) {
                observePolicy?.(defaultMicrotestProfile(), request);
            }
        );
        scope.assert.deepEqual(started, []);
        return scope.assert.collect();
    })
]);
