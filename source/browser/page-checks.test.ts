import { suite, table, test } from '@overkill-dev/test';
import type { Locator } from 'playwright-core';
import type { FailedCompositeCheck } from '../assertion-protocol/assertion-node-shape.ts';
import { serializeValue } from '../compare/serialized-value.ts';
import type { RunResult, TestFailure } from '../engine/run-result.ts';
import type { EngineCaseBody } from '../test-support/create-test-engine.ts';
import { executeSingleBody } from '../test-support/execute-assertion-case.ts';
import {
    createContextDouble,
    createExpectRecording,
    createLocatorDouble,
    type ExpectRecording
} from '../test-support/page-expect-recording.ts';
import { createPageChecks, type PageChecks } from './page-checks.ts';

type Scope = Parameters<EngineCaseBody>[0];
type RunCheck = (scope: Scope, onPage: PageChecks, locator: Locator) => Promise<void>;
type CheckRun = { readonly recording: ExpectRecording; readonly result: RunResult; readonly locator: Locator; };

const red = '\u{1B}[31m';
const defaultColor = '\u{1B}[39m';

async function meetCondition(): Promise<void> {
    return undefined;
}

function missCondition(matcherResult: unknown): () => Promise<void> {
    return async function rejectExpectation() {
        throw Object.assign(new Error(`${red}expect(locator) failed${defaultColor}`), { matcherResult });
    };
}

async function runCheck(check: RunCheck, settle: () => Promise<void>): Promise<CheckRun> {
    const recording = createExpectRecording(settle);
    const onPage = createPageChecks(async function loadExpect() {
        return recording.expectLocator;
    });
    const locator = createLocatorDouble("getByRole('alert')", createContextDouble());
    const result = await executeSingleBody(async function runOneCheck(scope) {
        await check(scope, onPage, locator);
        return scope.assert.collect();
    });
    return { recording, result, locator };
}

function firstFailure(result: RunResult): TestFailure | null {
    const outcome = result.perTest[0]?.outcome;
    return outcome?.kind === 'fail' ? outcome.failures[0] : null;
}

function failedCheck(run: CheckRun): FailedCompositeCheck {
    const failure = firstFailure(run.result);
    const check = failure?.kind === 'assertion' ? failure.checks[0] : null;
    if (check?.kind !== 'composite') {
        throw new Error('Expected a failed page check.');
    }
    return check;
}

const expectsText: RunCheck = async function (scope, onPage, locator) {
    await scope.assert(onPage.hasText(), locator, 'Paid');
};

const checks = [
    {
        name: 'attached',
        async run(scope: Scope, onPage: PageChecks, locator: Locator) {
            await scope.assert(onPage.attached(), locator);
        },
        call: { matcher: 'toBeAttached', parameters: [ true ] },
        summary: 'to be attached',
        expected: 'attached'
    },
    {
        name: 'detached',
        async run(scope: Scope, onPage: PageChecks, locator: Locator) {
            await scope.assert(onPage.detached(), locator);
        },
        call: { matcher: 'toBeAttached', parameters: [ false ] },
        summary: 'to be detached',
        expected: 'detached'
    },
    {
        name: 'hidden',
        async run(scope: Scope, onPage: PageChecks, locator: Locator) {
            await scope.assert(onPage.hidden(), locator);
        },
        call: { matcher: 'toBeHidden', parameters: [] },
        summary: 'to be hidden',
        expected: 'hidden'
    },
    {
        name: 'visible',
        async run(scope: Scope, onPage: PageChecks, locator: Locator) {
            await scope.assert(onPage.visible(), locator);
        },
        call: { matcher: 'toBeVisible', parameters: [] },
        summary: 'to be visible',
        expected: 'visible'
    },
    {
        name: 'hasText',
        run: expectsText,
        call: { matcher: 'toHaveText', parameters: [ 'Paid' ] },
        summary: 'to have the expected text',
        expected: 'Paid'
    },
    {
        name: 'hasValue',
        async run(scope: Scope, onPage: PageChecks, locator: Locator) {
            await scope.assert(onPage.hasValue(), locator, /25/u);
        },
        call: { matcher: 'toHaveValue', parameters: [ /25/u ] },
        summary: 'to have the expected value',
        expected: /25/u
    },
    {
        name: 'hasAttribute',
        async run(scope: Scope, onPage: PageChecks, locator: Locator) {
            await scope.assert(onPage.hasAttribute(), locator, { name: 'href', value: '/pay' });
        },
        call: { matcher: 'toHaveAttribute', parameters: [ 'href', '/pay' ] },
        summary: 'to have the expected "href" attribute',
        expected: '/pay'
    }
];

export const testNode = suite('Page checks', [
    table({
        title: 'delegate to Playwright',
        cases: checks,
        caseTitle({ name }) {
            return name;
        },
        async test(scope) {
            const { run, call } = scope.parameters;
            const { recording } = await runCheck(run, meetCondition);
            scope.assert.deepEqual<unknown, unknown>(recording.calls, [ { ...call, timeout: null } ]);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'pass when the condition is met',
        cases: checks,
        caseTitle({ name }) {
            return name;
        },
        async test(scope) {
            const { result } = await runCheck(scope.parameters.run, meetCondition);
            scope.assert.equal(result.status, 'passed');
            return scope.assert.collect();
        }
    }),
    table({
        title: 'report expected and actual when the condition is not met',
        cases: checks,
        caseTitle({ name }) {
            return name;
        },
        async test(scope) {
            const { run, summary, expected } = scope.parameters;
            const check = failedCheck(await runCheck(run, missCondition({ actual: 'seen on the page' })));
            scope.assert.deepEqual(
                { summary: check.summary, expected: check.expected, actual: check.actual },
                {
                    summary: `Expected getByRole('alert') ${summary}.`,
                    expected: serializeValue(expected),
                    actual: serializeValue('seen on the page')
                }
            );
            return scope.assert.collect();
        }
    }),
    test('pass the locator on unchanged', async function (scope) {
        const { recording, locator } = await runCheck(expectsText, meetCondition);
        scope.assert.equal(recording.locators[0], locator);
        return scope.assert.collect();
    }),
    test('pass the signal of the test on', async function (scope) {
        const signals: AbortSignal[] = [];
        const { recording } = await runCheck(async function (testScope, onPage, locator) {
            signals.push(testScope.signal);
            await testScope.assert(onPage.visible(), locator);
        }, meetCondition);
        scope.assert.equal(recording.signals[0], signals[0]);
        return scope.assert.collect();
    }),
    test('pass an explicit timeout on', async function (scope) {
        const { recording } = await runCheck(async function (testScope, onPage, locator) {
            await testScope.assert(onPage.visible({ timeout: 40 }), locator);
        }, meetCondition);
        scope.assert.equal(recording.calls[0]?.timeout, 40);
        return scope.assert.collect();
    }),
    test('reject an invalid timeout before waiting', function (scope) {
        const onPage = createPageChecks(async function loadExpect() {
            return createExpectRecording(meetCondition).expectLocator;
        });
        scope.assert.throws(function () {
            onPage.visible({ timeout: 0 });
        }, { name: 'TypeError' });
        return scope.assert.collect();
    }),
    test('show the message of Playwright without color codes', async function (scope) {
        const [ child ] = failedCheck(await runCheck(expectsText, missCondition({ actual: 'Open' }))).children;
        scope.assert.equal(child.kind === 'foreign' ? child.error.message : child.kind, 'expect(locator) failed');
        return scope.assert.collect();
    }),
    table({
        title: 'still fail without a reported actual value',
        cases: [ undefined, null, 'unexpected' ],
        caseTitle(matcherResult) {
            return `when the result is ${String(matcherResult)}`;
        },
        async test(scope) {
            const check = failedCheck(await runCheck(expectsText, missCondition(scope.parameters)));
            scope.assert.deepEqual(check.actual, serializeValue(undefined));
            return scope.assert.collect();
        }
    })
]);
