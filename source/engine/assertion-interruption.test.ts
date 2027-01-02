import { createDeterministicClock, type DeterministicClock } from '@enormora/clock';
import { suite, table, test } from '@overkill-dev/test';
import { defineCompositeAssertion } from '../assert/assertion-extension.ts';
import type { EngineCaseBody } from '../test-support/create-test-engine.ts';
import { runSupervisedCase } from '../test-support/supervised-case.ts';
import { createExecutionSupervision, type ConcurrentCase, type ExecutionSupervision } from './execution-supervision.ts';

type Interruption = { readonly clock: DeterministicClock; readonly supervision: ExecutionSupervision; };

const softTimeoutMilliseconds = 100;
const timeoutPolicy = { hardTimeoutMilliseconds: 1000, timeoutMilliseconds: softTimeoutMilliseconds };

async function runUninterrupted(body: EngineCaseBody): Promise<ConcurrentCase> {
    return await runSupervisedCase({
        clock: createDeterministicClock({ initialUnixEpochMicroseconds: 0n }),
        supervision: createExecutionSupervision(),
        timeoutPolicy,
        controls: {},
        body
    });
}

async function rejectOnceAborted(signal: AbortSignal, started: () => void): Promise<void> {
    await new Promise<never>(function waitForAbort(_resolve, reject) {
        signal.addEventListener('abort', function stopWaiting() {
            reject(new Error('The wait was stopped.'));
        }, { once: true });
        started();
    });
}

const waitsUntilAborted = defineCompositeAssertion({
    name: 'waitsUntilAborted',
    async assert(check, started: () => void) {
        return await check.fromRejectable('endless wait', async function waitWithoutEnd() {
            await rejectOnceAborted(check.signal, started);
        });
    }
});

const receivesSignal = defineCompositeAssertion({
    name: 'receivesSignal',
    assert(check, signal: AbortSignal) {
        return check.equal(check.signal, signal);
    }
});

const annotatedCheckReceivesSignal = defineCompositeAssertion({
    name: 'annotatedCheckReceivesSignal',
    assert(check, signal: AbortSignal) {
        return check.equal(check.annotated('annotated').signal, signal);
    }
});

async function interruptWait(
    interrupt: (interruption: Interruption) => void
): Promise<ConcurrentCase> {
    const clock = createDeterministicClock({ initialUnixEpochMicroseconds: 0n });
    const supervision = createExecutionSupervision();
    const waiting = Promise.withResolvers<undefined>();
    const running = runSupervisedCase({
        clock,
        supervision,
        timeoutPolicy,
        controls: {},
        async body(scope) {
            await scope.assert(waitsUntilAborted, function reportStarted() {
                waiting.resolve(undefined);
            });
            return scope.assert.collect();
        }
    });
    await waiting.promise;
    interrupt({ clock, supervision });
    return await running;
}

function failureKinds(executed: ConcurrentCase): readonly string[] {
    const { outcome } = executed.result;
    return outcome?.kind === 'fail'
        ? outcome.failures.map(function readKind({ kind }) {
            return kind;
        })
        : [];
}

export const testNode = suite('Interrupted custom assertion', [
    table({
        title: 'receives the signal of its test',
        cases: [ receivesSignal, annotatedCheckReceivesSignal ],
        caseTitle(_reference, index) {
            return index === 0 ? 'directly' : 'through an annotated check';
        },
        async test(scope) {
            const reference = scope.parameters;
            const executed = await runUninterrupted(function (testScope) {
                testScope.assert(reference, testScope.signal);
                return testScope.assert.collect();
            });
            scope.assert.equal(executed.result.verdict, 'pass');
            return scope.assert.collect();
        }
    }),
    test('fails with its own evidence when the soft timeout stops a foreign check', async function (scope) {
        const executed = await interruptWait(function reachSoftTimeout({ clock }) {
            clock.advanceByMilliseconds(softTimeoutMilliseconds);
        });
        scope.assert.deepEqual(failureKinds(executed), [ 'assertion', 'timeout' ]);
        return scope.assert.collect();
    }),
    test('leaves the case inconclusive when a cancelled run stops a foreign check', async function (scope) {
        const executed = await interruptWait(function cancelRun({ supervision }) {
            supervision.cancel();
        });
        scope.assert.equal(executed.result.outcome?.kind, 'inconclusive');
        return scope.assert.collect();
    }),
    test('reports only the missing await when the test ends during a foreign check', async function (scope) {
        const unawaited: Promise<void>[] = [];
        const executed = await runUninterrupted(function (testScope) {
            unawaited.push(testScope.assert(waitsUntilAborted, function ignoreStart() {
                return undefined;
            }));
            return testScope.assert.collect();
        });
        const [ completion ] = await Promise.allSettled(unawaited);
        scope.assert.deepEqual(
            {
                kinds: failureKinds(executed),
                rejection: completion?.status === 'rejected' && completion.reason instanceof Error
                    ? completion.reason.name
                    : null
            },
            { kinds: [ 'test-contract', 'test-contract' ], rejection: 'TestContractSignalError' }
        );
        return scope.assert.collect();
    })
]);
