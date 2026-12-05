import { AsyncResource } from 'node:async_hooks';
import { channel } from 'node:diagnostics_channel';
import { setTimeout as scheduleTimer, clearTimeout as cancelTimer } from 'node:timers';
import { defineMacro, type Suite, suite, test, type TestScope } from '@overkill-dev/test';
import { createRuntimeCapabilityPolicy, type RuntimeCapabilityPolicy } from '../run/capability-policy.ts';
import { observeProcessIpcListeners } from '../run/node-process-policy-observation.ts';
import { createAsyncLeakMonitor } from '../engine/async-leak-diagnostics.ts';
import { withExecutionObservation } from '../engine/execution-observation.ts';
import { registerExecutionDisposal, withRunnerInfrastructure } from '../execution-ownership.ts';
import { createTestEngine } from './create-test-engine.ts';

const timerLifetimeMilliseconds = 60_000;
const external = new AsyncResource('external guard ownership probe');
const consoleChannel = channel('console.log');
const permissionChannel = channel('node:permission-model:fs');
type PolicyTestCase = Parameters<RuntimeCapabilityPolicy['runAttempt']>[0];

function policy(): RuntimeCapabilityPolicy {
    const environment = {};
    return createRuntimeCapabilityPolicy({
        dependencies: {
            observeIpcListeners(record) {
                return observeProcessIpcListeners(process, record, new WeakSet());
            },
            observeProcessExit() {
                return function stopExitObservation() {
                    return undefined;
                };
            },
            readEnvironment() {
                return environment;
            },
            readStorage() {
                return null;
            }
        },
        observedStderr: false,
        observedStdout: false
    });
}

function guardCase(): PolicyTestCase {
    const engine = createTestEngine();
    return engine
        .createTestPlan(engine.createRoot({
            title: 'guard ownership',
            annotations: {},
            controls: {},
            children: [ engine.createTestCase({
                title: 'case',
                annotations: {},
                controls: {},
                definitionLocations: [ { kind: 'unknown' } ],
                body(scope) {
                    scope.assert.true(true);
                    return scope.assert.collect();
                }
            }) ]
        }))
        .cases[0];
}

function publishDiagnostics(): void {
    consoleChannel.publish({});
    permissionChannel.publish({ permission: 'FileSystemWrite', resource: 'guard-probe' });
}

function createGuardTimer(cleanup: TestScope['cleanup']): void {
    const timer = scheduleTimer(function unusedGuardTimer() {
        return undefined;
    }, timerLifetimeMilliseconds);
    cleanup(function closeGuardTimer() {
        cancelTimer(timer);
    });
}

const guardOwnershipTitle = 'native guard ownership';

function receiveInfrastructureMessage(): void {
    return undefined;
}

function authorGuardOwnershipSuite(): Suite {
    return suite(guardOwnershipTitle, [
        test('retains native timer restrictions while excluding infrastructure timers', async function (scope) {
            const observed = policy();
            scope.cleanup(function stopTimerPolicy() {
                observed.takeRunErrors();
            });
            const testCase = guardCase();
            await observed.runAttempt(testCase, { index: 0 }, async function allocateObservedTimers() {
                createGuardTimer(scope.cleanup);
                withRunnerInfrastructure(function allocateWatchdog() {
                    createGuardTimer(scope.cleanup);
                });
            });
            const errors = observed.takeAttemptErrors(testCase, { index: 0 });
            scope.assert.equal(errors.length, 1);
            scope.assert.partialDeepEqual(errors, [ {
                attributedTo: testCase.id,
                attributedToAttempt: { index: 0 },
                subtype: 'runtime-policy',
                cause: { capability: 'timer' }
            } ]);
            scope.assert.deepEqual(observed.takeRunErrors(), []);
            return scope.assert.collect();
        }),
        test('does not dispose unowned infrastructure when an unrelated run ends', async function (scope) {
            let disposed = false;
            const unregister = external.runInAsyncScope(function unownedInfrastructure() {
                return withRunnerInfrastructure(function registerUnownedResource() {
                    return registerExecutionDisposal(function disposeExternalResource() {
                        disposed = true;
                    });
                });
            });
            await withExecutionObservation(async function unrelatedRun() {
                return undefined;
            });
            unregister();
            scope.assert.false(disposed);
            return scope.assert.collect();
        }),
        test('retains late diagnostics from a closed invocation as run errors', async function (scope) {
            const previous = policy();
            const testCase = guardCase();
            const late = await previous.runAttempt(testCase, { index: 0 }, async function capturePreviousRun() {
                return new AsyncResource('previous invocation');
            });
            previous.takeRunErrors();
            const current = policy();
            scope.cleanup(function closeInvocationProbe() {
                late.emitDestroy();
                current.takeRunErrors();
            });
            await current.runAttempt(testCase, { index: 0 }, async function nextInvocation() {
                late.runInAsyncScope(publishDiagnostics);
            });
            scope.assert.deepEqual(current.takeAttemptErrors(testCase, { index: 0 }), []);
            scope.assert.deepEqual(
                current.takeRunErrors().map(function subtype(error) {
                    return error.subtype;
                }),
                [
                    'attribution-drift',
                    'attribution-drift'
                ]
            );
            return scope.assert.collect();
        }),
        test('retains unknown diagnostics at run level', async function (scope) {
            const observed = policy();
            external.runInAsyncScope(publishDiagnostics);
            const errors = observed.takeRunErrors();
            scope.assert.deepEqual(
                errors.map(function subtype(error) {
                    return error.subtype;
                }),
                [
                    'runtime-policy',
                    'permission'
                ]
            );
            scope.assert.true(errors.every(function unowned(error) {
                return error.attributedTo === null;
            }));
            return scope.assert.collect();
        }),
        test('isolates diagnostics from another live run', async function (scope) {
            const first = policy();
            const second = policy();
            try {
                await first.runAttempt(guardCase(), { index: 0 }, async function publishOwnedEffects() {
                    publishDiagnostics();
                });
                scope.assert.deepEqual(second.takeRunErrors(), []);
                scope.assert.deepEqual(first.takeRunErrors(), []);
                scope.assert.deepEqual(
                    first.takeAttemptErrors(guardCase(), { index: 0 }).map(function subtype(error) {
                        return error.subtype;
                    }),
                    [ 'runtime-policy', 'permission' ]
                );
            } finally {
                first.takeRunErrors();
                second.takeRunErrors();
            }
            return scope.assert.collect();
        }),
        test('excludes infrastructure without disabling test diagnostics', async function (scope) {
            const observed = policy();
            const testCase = guardCase();
            const listener = receiveInfrastructureMessage;
            try {
                await observed.runAttempt(testCase, { index: 0 }, async function exerciseOwnership() {
                    withRunnerInfrastructure(function infrastructureEffects() {
                        publishDiagnostics();
                        process.on('message', listener);
                    });
                    publishDiagnostics();
                });
                scope.assert.deepEqual(
                    observed.takeAttemptErrors(testCase, { index: 0 }).map(function subtype(error) {
                        return error.subtype;
                    }),
                    [ 'runtime-policy', 'permission' ]
                );
                scope.assert.deepEqual(observed.takeRunErrors(), []);
            } finally {
                process.removeListener('message', listener);
                observed.takeRunErrors();
            }
            return scope.assert.collect();
        }),
        test('retains late console and permission origins without blaming the next attempt', async function (scope) {
            const observed = policy();
            const testCase = guardCase();
            const late = await observed.runAttempt(testCase, { index: 0 }, async function captureOrigin() {
                return new AsyncResource('finished guard attempt');
            });
            scope.cleanup(function closeLateObservation() {
                late.emitDestroy();
                observed.takeRunErrors();
            });
            await observed.runAttempt(testCase, { index: 1 }, async function nextAttempt() {
                late.runInAsyncScope(publishDiagnostics);
            });
            const errors = observed.takeRunErrors();
            scope.assert.partialDeepEqual(errors, [
                { subtype: 'attribution-drift', attributedTo: null },
                { subtype: 'attribution-drift', attributedTo: null }
            ]);
            scope.assert.partialDeepEqual(errors[0]?.cause, {
                origin: { case: testCase.id, work: testCase.workId, attempt: { index: 0 } }
            });
            scope.assert.deepEqual(observed.takeAttemptErrors(testCase, { index: 1 }), []);
            return scope.assert.collect();
        }),
        test('stops native subscriptions after failure and ignores later direct reports', async function (scope) {
            const listenersBefore = process.listenerCount('newListener');
            const created = await withExecutionObservation(async function failedBoundary() {
                const observed = policy();
                await scope.assert.rejects(async function failCollection() {
                    return await observed.runLoad(async function failedImport() {
                        throw new Error('guard collection sentinel');
                    });
                }, { message: 'guard collection sentinel' });
                return observed;
            });
            scope.assert.equal(process.listenerCount('newListener'), listenersBefore);
            external.runInAsyncScope(publishDiagnostics);
            created.takeRunErrors();
            created.recordViolation('console', 'after stop', 'observed');
            scope.assert.deepEqual(created.takeRunErrors(), []);
            return scope.assert.collect();
        }),
        test('tracks test promises while excluding infrastructure promises', async function (scope) {
            const monitor = createAsyncLeakMonitor();
            const testCase = guardCase();
            const pending = await monitor.runCase(testCase, async function allocatePromises() {
                const infrastructure = withRunnerInfrastructure(function pendingInfrastructure() {
                    return Promise.withResolvers<undefined>();
                });
                return { infrastructure, test: Promise.withResolvers<undefined>() };
            });
            scope.cleanup(function settleTrackedPromises() {
                pending.infrastructure.resolve(undefined);
                pending.test.resolve(undefined);
                monitor.stop();
            });
            scope.assert.partialDeepEqual(monitor.casePromiseLeakError(testCase)?.cause, { pendingPromiseCount: 1 });
            return scope.assert.collect();
        })
    ]);
}

export const guardOwnershipProbe = {
    title: guardOwnershipTitle,
    createSuite: defineMacro(authorGuardOwnershipSuite)
};
export const nativeGuardProbeUrl = import.meta.url;
