import { setImmediate as waitForImmediate } from 'node:timers/promises';
import { createDeterministicClock, type DeterministicClock } from '@enormora/clock';
import { suite, test } from '@overkill-dev/test';
import { defineCompositeAssertion } from '../assert/assertion-extension.ts';
import {
    defineResource,
    defineRuntime,
    defineRuntimeMatrix,
    type EmptyResourceDependencies,
    type ResourceDefinition,
    type RuntimeDefinition
} from '../packages/resources/resources.entry-point.ts';
import { withRuntime } from '../packages/test/resources.entry-point.ts';
import { expandRuntimeMatrices } from '../test-backbone/runtime-matrix-expansion.ts';
import { createTestEngine, type EngineCaseBody } from '../test-support/create-test-engine.ts';
import {
    createPageTestRunner,
    type PageTestRequest,
    type PageTestResult,
    type RunPageTest
} from './page-test-runner.ts';
import type { UncaughtPageError } from './uncaught-page-error.ts';

const stoppedByTimeout = defineCompositeAssertion({
    name: 'stoppedByTimeout',
    async assert(check, reachTimeout: () => void) {
        return await check.fromRejectable('stopped check', async function stopAtTimeout() {
            reachTimeout();
            await Promise.reject(new Error('The check was stopped.'));
        });
    }
});

type Page = {
    readonly clock: DeterministicClock;
    readonly isObserved: () => boolean;
    readonly raise: (error: UncaughtPageError) => void;
    readonly run: RunPageTest;
};

function openPage(): Page {
    const clock = createDeterministicClock({ initialUnixEpochMicroseconds: 0n });
    const receivers = new Set<(error: UncaughtPageError) => void>();
    return {
        clock,
        isObserved() {
            return receivers.size > 0;
        },
        raise(error) {
            for (const receive of receivers) {
                receive(error);
            }
        },
        run: createPageTestRunner({
            observeUncaughtErrors(receive) {
                receivers.add(receive);
                return {
                    stop() {
                        receivers.delete(receive);
                    },
                    async waitForPendingErrors() {
                        await waitForImmediate();
                    }
                };
            },
            wallClock: clock
        })
    };
}

function planTest(body: EngineCaseBody): PageTestRequest['plan'] {
    const engine = createTestEngine();
    return engine.createTestPlan(engine.createRoot({
        annotations: {},
        children: [ engine.createTestCase({
            annotations: {},
            body,
            controls: {},
            definitionLocations: [ { kind: 'unknown' } ],
            title: 'page test'
        }) ],
        controls: {},
        title: 'page root'
    }));
}

function requestTest(body: EngineCaseBody, overrides: Partial<PageTestRequest>): PageTestRequest {
    const plan = planTest(body);
    const { signal } = new AbortController();
    return {
        attempt: { index: 0 },
        plan,
        seed: 0n,
        signal,
        timeoutMilliseconds: null,
        work: plan.cases[0].workId,
        ...overrides
    };
}

const passingBody: EngineCaseBody = function (scope) {
    scope.assert.equal(1, 1);
    return scope.assert.collect();
};
const failingBody: EngineCaseBody = function (scope) {
    scope.assert.equal(1, 2);
    return scope.assert.collect();
};

async function verdictOf(run: Promise<PageTestResult>): Promise<string> {
    const { executed } = await run;
    return executed.result.verdict;
}

async function runInNewPage(body: EngineCaseBody): Promise<PageTestResult> {
    return await openPage().run(requestTest(body, {}));
}

type NamedEngine = RuntimeDefinition<
    'engine',
    { readonly engine: string; },
    { readonly engineName: ResourceDefinition<string, string, EmptyResourceDependencies>; }
>;

function defineNamedEngine(engine: string): NamedEngine {
    const name = `${engine} name`;
    const engineName = defineResource({
        name,
        scope: 'per-case',
        requirements: [],
        acquire() {
            return engine;
        },
        dispose: null
    });
    return defineRuntime({ name: 'engine', dimensions: { engine }, requirements: [], resources: { engineName } });
}

const uncaughtError: UncaughtPageError = { kind: 'uncaught-exception', reason: new RangeError('test error') };

async function raiseAfterBody(page: Page): Promise<void> {
    await waitForImmediate();
    page.raise(uncaughtError);
}

export const testNode = suite('Page test runner', [
    test('passes a test whose checks hold', async function (scope) {
        scope.assert.equal(await verdictOf(runInNewPage(passingBody)), 'pass');
        return scope.assert.collect();
    }),
    test('fails a test whose check does not hold', async function (scope) {
        scope.assert.equal(await verdictOf(runInNewPage(failingBody)), 'fail');
        return scope.assert.collect();
    }),
    test('says that leaks were not checked', async function (scope) {
        const { leakDiagnostics } = await runInNewPage(passingBody);
        scope.assert.deepEqual(leakDiagnostics, {
            activeResources: { kind: 'unavailable', reason: 'A browser page cannot list its active resources.' },
            promises: { kind: 'unavailable', reason: 'A browser page cannot observe pending promises.' }
        });
        return scope.assert.collect();
    }),
    test('rejects a test that the page does not define', async function (scope) {
        const { work } = requestTest(passingBody, {});
        await scope.assert.rejects(async function runUnknownTest() {
            await openPage().run(requestTest(passingBody, {
                work: { ...work, case: { ...work.case, title: 'unknown test' } }
            }));
        }, { message: 'The page has no test [null,[],"unknown test",null].' });
        return scope.assert.collect();
    }),
    test('rejects a second test while one is running', async function (scope) {
        const page = openPage();
        const release = Promise.withResolvers<undefined>();
        const first = page.run(requestTest(async function (testScope) {
            await release.promise;
            testScope.assert.equal(1, 1);
            return testScope.assert.collect();
        }, {}));
        await scope.assert.rejects(async function runNextTest() {
            await page.run(requestTest(passingBody, {}));
        }, {
            message: 'This page is already running a test. Run one test at a time in a page.'
        });
        release.resolve(undefined);
        await first;
        return scope.assert.collect();
    }),
    test('runs the next test after the first one ended', async function (scope) {
        const page = openPage();
        await page.run(requestTest(failingBody, {}));
        const next = page.run(requestTest(passingBody, {}));
        scope.assert.equal(await verdictOf(next), 'pass');
        return scope.assert.collect();
    }),
    test('fails a test that exceeds its timeout', async function (scope) {
        const page = openPage();
        const { executed } = await page.run(requestTest(async function (testScope) {
            page.clock.advanceByMilliseconds(5);
            await Promise.resolve();
            testScope.assert.equal(testScope.signal.aborted, true);
            return testScope.assert.collect();
        }, { timeoutMilliseconds: 5 }));
        scope.assert.deepEqual(executed.result.outcome?.kind === 'fail' ? executed.result.outcome.failures : [], [
            { deadlineMilliseconds: 5, elapsedMilliseconds: 5, kind: 'timeout' }
        ]);
        return scope.assert.collect();
    }),
    test('reports what a foreign check was doing when the timeout stopped it', async function (scope) {
        const page = openPage();
        const { executed } = await page.run(requestTest(async function (testScope) {
            await testScope.assert(stoppedByTimeout, function reachTimeout() {
                page.clock.advanceByMilliseconds(5);
            });
            return testScope.assert.collect();
        }, { timeoutMilliseconds: 5 }));
        const { outcome } = executed.result;
        scope.assert.equal(outcome?.kind === 'fail' ? outcome.failures[0].kind : null, 'assertion');
        return scope.assert.collect();
    }),
    test('reports a cancelled test as inconclusive', async function (scope) {
        const cancellation = new AbortController();
        const result = openPage().run(requestTest(function (testScope) {
            cancellation.abort(new Error('test cancellation'));
            testScope.signal.throwIfAborted();
            return testScope.assert.collect();
        }, { signal: cancellation.signal }));
        scope.assert.equal(await verdictOf(result), 'inconclusive');
        return scope.assert.collect();
    }),
    test('does not start the body of a test that is already cancelled', async function (scope) {
        let started = false;
        await openPage().run(requestTest(function (testScope) {
            started = true;
            return testScope.assert.collect();
        }, { signal: AbortSignal.abort() }));
        scope.assert.equal(started, false);
        return scope.assert.collect();
    }),
    test('ends the first test of a page when an uncaught error occurs', async function (scope) {
        const page = openPage();
        const abandoned = Promise.withResolvers<never>();
        const verdict = await verdictOf(page.run(requestTest(async function () {
            page.raise(uncaughtError);
            return await abandoned.promise;
        }, {})));
        abandoned.reject(new Error('test abandonment'));
        scope.assert.equal(verdict, 'crashed');
        return scope.assert.collect();
    }),
    test('attributes an uncaught error to the first test of a page', async function (scope) {
        const page = openPage();
        const request = requestTest(function (testScope) {
            page.raise(uncaughtError);
            return testScope.assert.collect();
        }, {});
        const { executed } = await page.run(request);
        scope.assert.deepEqual(
            executed.runnerErrors.map(function readWork({ attributedToWork }) {
                return attributedToWork;
            }),
            [ request.work ]
        );
        return scope.assert.collect();
    }),
    test('attributes an uncaught error that surfaces right after the body', async function (scope) {
        const page = openPage();
        const late: Promise<void>[] = [];
        const result = page.run(requestTest(function (testScope) {
            late.push(raiseAfterBody(page));
            testScope.assert.equal(1, 1);
            return testScope.assert.collect();
        }, {}));
        scope.assert.equal(await verdictOf(result), 'crashed');
        await Promise.all(late);
        return scope.assert.collect();
    }),
    test('refuses further tests in a page after a crash', async function (scope) {
        const page = openPage();
        await page.run(requestTest(function (testScope) {
            page.raise(uncaughtError);
            return testScope.assert.collect();
        }, {}));
        await scope.assert.rejects(async function runNextTest() {
            await page.run(requestTest(passingBody, {}));
        }, {
            message: 'An uncaught error ended an earlier test in this page. Load a new page for the next test.'
        });
        return scope.assert.collect();
    }),
    test('does not blame a later test for an uncaught error', async function (scope) {
        const page = openPage();
        await page.run(requestTest(passingBody, {}));
        const { executed } = await page.run(requestTest(function (testScope) {
            page.raise({ kind: 'unhandled-rejection', reason: 'test reason' });
            testScope.assert.equal(1, 1);
            return testScope.assert.collect();
        }, {}));
        scope.assert.deepEqual(
            { verdict: executed.result.verdict, errors: executed.runnerErrors },
            {
                errors: [ {
                    attributedTo: null,
                    attributedToAttempt: null,
                    attributedToWork: null,
                    cause: { reason: { message: 'test reason', name: 'Error', stack: null } },
                    diagnostics: [],
                    message: 'Unhandled rejection: test reason',
                    subtype: 'unhandled-rejection'
                } ],
                verdict: 'pass'
            }
        );
        return scope.assert.collect();
    }),
    test('stops observing the page once the test ended', async function (scope) {
        const page = openPage();
        await page.run(requestTest(passingBody, {}));
        scope.assert.equal(page.isObserved(), false);
        return scope.assert.collect();
    }),
    test('runs cleanups in reverse order before it returns', async function (scope) {
        const events: string[] = [];
        await openPage().run(requestTest(function (testScope) {
            testScope.cleanup(function first() {
                events.push('first');
            });
            testScope.cleanup(function second() {
                events.push('second');
            });
            return testScope.assert.collect();
        }, {}));
        scope.assert.deepEqual(events, [ 'second', 'first' ]);
        return scope.assert.collect();
    }),
    test('runs the runtime variant that its work names', async function (scope) {
        const seen: string[] = [];
        const engines = defineRuntimeMatrix({
            name: 'engines',
            variants: { first: defineNamedEngine('first'), second: defineNamedEngine('second') }
        });
        const plan = expandRuntimeMatrices(planTest(withRuntime(engines, function (testScope) {
            seen.push(testScope.runtimes.engines.engineName);
            testScope.assert.equal(1, 1);
            return testScope.assert.collect();
        })));
        for (const { workId } of plan.cases) {
            await openPage().run(requestTest(passingBody, { plan, work: workId }));
        }
        scope.assert.deepEqual(seen, [ 'first', 'second' ]);
        return scope.assert.collect();
    })
]);
