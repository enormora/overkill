import { setImmediate as waitForImmediate } from 'node:timers/promises';
import { suite, table, test } from '@overkill-dev/test';
import { encodeDocumentTestReply, maximumReplyCharacters } from '../in-page/document-test-reply.ts';
import { createCaseId, createDefaultWorkId } from '../test-backbone/identity.ts';
import type { DocumentTestRequest, RemoteCaseResult } from '../test-backbone/remote-case-body.ts';
import type { TestOutcome } from '../test-backbone/test-result.ts';
import { createTestDocument } from './page-document.ts';

const work = createDefaultWorkId(createCaseId('page.test.ts', [], 'runs in a page', null));
const otherWork = createDefaultWorkId(createCaseId('page.test.ts', [], 'other test', null));
const request: DocumentTestRequest = { attempt: { index: 1 }, seed: 7n, work };
const passed: RemoteCaseResult = { kind: 'completed', outcome: { kind: 'pass' }, runnerErrors: [] };
const { signal: uninterrupted } = new AbortController();
const passedReply = encodeDocumentTestReply(request, passed);

function failWith(message: string): RemoteCaseResult {
    const outcome: TestOutcome = {
        kind: 'fail',
        failures: [ { kind: 'body-error', error: { message, name: 'Error', stack: null, thrown: null } } ]
    };
    return { kind: 'completed', outcome, runnerErrors: [] };
}

function failPlan(actual: unknown): RemoteCaseResult {
    const failure = { kind: 'test-contract', actual, code: 'invalid-plan', expected: 'a count', summary: '' } as const;
    return { kind: 'completed', outcome: { kind: 'fail', failures: [ failure ] }, runnerErrors: [] };
}

async function requestReply(reply: string): Promise<RemoteCaseResult> {
    const document = createTestDocument({
        async cancelTest() {
            return undefined;
        },
        async runTest() {
            return reply;
        }
    });
    return await document.runTest(request, uninterrupted);
}

function crashMessages(result: RemoteCaseResult): readonly string[] {
    return result.kind === 'crashed'
        ? result.runnerErrors.map(function readMessage({ message, subtype }) {
            return `${subtype}: ${message}`;
        })
        : [];
}

const untrustedReplies = [
    { title: 'text that is no reply', reply: 'pass', message: 'The page sent an invalid test result.' },
    {
        title: 'an unknown result',
        reply: passedReply.replace('completed', 'unknown'),
        message: 'The page sent an invalid test result.'
    },
    {
        title: 'the result of another test',
        reply: encodeDocumentTestReply({ ...request, work: otherWork }, passed),
        message: 'The page sent the result of another test.'
    },
    {
        title: 'the result of another attempt',
        reply: encodeDocumentTestReply({ ...request, attempt: { index: 0 } }, passed),
        message: 'The page sent the result of another test.'
    },
    {
        title: 'more text than the limit',
        reply: passedReply.padEnd(maximumReplyCharacters + 1),
        message: 'The page sent a test result that is too large.'
    }
] as const;

const valuesWithoutJson = [
    { value: Number.NaN, received: 'NaN' },
    { value: Number.NEGATIVE_INFINITY, received: '-Infinity' },
    { value: 5n, received: '5' }
] as const;

export const testNode = suite('Test document in a page', [
    test('returns the result of the page', async function (scope) {
        scope.assert.deepEqual(await requestReply(passedReply), passed);
        return scope.assert.collect();
    }),
    table({
        title: 'ends as crashed for',
        cases: untrustedReplies,
        caseTitle({ title }) {
            return title;
        },
        async test(scope) {
            const { message, reply } = scope.parameters;
            scope.assert.deepEqual(crashMessages(await requestReply(reply)), [ `crash: ${message}` ]);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'describes a value that JSON cannot carry',
        cases: valuesWithoutJson,
        caseTitle({ received }) {
            return received;
        },
        async test(scope) {
            const { received, value } = scope.parameters;
            const reply = encodeDocumentTestReply(request, failPlan(value));
            scope.assert.deepEqual(await requestReply(reply), failPlan(received));
            return scope.assert.collect();
        }
    }),
    test('ends as crashed when the page measured a result above the limit', async function (scope) {
        const oversized = failWith('x'.repeat(maximumReplyCharacters));
        const [ message = '' ] = crashMessages(await requestReply(encodeDocumentTestReply(request, oversized)));
        const length = encodeDocumentTestReply(request, failWith('')).length + maximumReplyCharacters;
        scope.assert.equal(
            message,
            `crash: The page has a test result with ${length} characters. The limit is ${maximumReplyCharacters}.`
        );
        return scope.assert.collect();
    }),
    test('attributes a lost page to the running attempt', async function (scope) {
        const cause = new Error('Execution context was destroyed.');
        const document = createTestDocument({
            async cancelTest() {
                return undefined;
            },
            async runTest() {
                throw cause;
            }
        });
        scope.assert.deepEqual(await document.runTest(request, uninterrupted), {
            kind: 'crashed',
            runnerErrors: [ {
                attributedTo: work.case,
                attributedToAttempt: request.attempt,
                attributedToWork: work,
                cause,
                diagnostics: [],
                message: 'The page was closed or replaced before its test finished.',
                subtype: 'crash'
            } ]
        });
        return scope.assert.collect();
    }),
    test('starts nothing in the page after a cancellation', async function (scope) {
        const requests: string[] = [];
        const document = createTestDocument({
            async cancelTest() {
                requests.push('cancel');
            },
            async runTest(message) {
                requests.push(message);
                return passedReply;
            }
        });
        const result = await document.runTest(request, AbortSignal.abort());
        scope.assert.deepEqual(
            { requests, result },
            {
                requests: [],
                result: {
                    kind: 'completed',
                    outcome: { kind: 'inconclusive', reason: 'The test was cancelled before its page started it.' },
                    runnerErrors: []
                }
            }
        );
        return scope.assert.collect();
    }),
    test('cancels the test in the page and still returns its result', async function (scope) {
        const controller = new AbortController();
        const reply = Promise.withResolvers<string>();
        const document = createTestDocument({
            async cancelTest() {
                reply.resolve(passedReply);
                throw new Error('The page is gone.');
            },
            async runTest() {
                return await reply.promise;
            }
        });
        const running = document.runTest(request, controller.signal);
        await waitForImmediate();
        controller.abort();
        scope.assert.deepEqual(await running, passed);
        return scope.assert.collect();
    }),
    test('keeps waiting for the result when the page cannot be cancelled', async function (scope) {
        const controller = new AbortController();
        const reply = Promise.withResolvers<string>();
        const document = createTestDocument({
            async cancelTest() {
                throw new Error('The page did not answer.');
            },
            async runTest() {
                return await reply.promise;
            }
        });
        const running = document.runTest(request, controller.signal);
        controller.abort();
        await waitForImmediate();
        reply.resolve(passedReply);
        scope.assert.deepEqual(await running, passed);
        return scope.assert.collect();
    })
]);
