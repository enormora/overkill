import { suite, table, test } from '@overkill-dev/test';
import { createDeterministicClock } from '@enormora/clock';
import type { RunTestCaseOptions } from './case-execution-context.ts';
import { runTestCase } from './case-execution.ts';
import { createTerminalCase } from './case-completion.ts';
import { createCaseId, createDefaultWorkId } from './identity.ts';
import type { DocumentTestRequest, OpenTestDocument, RemoteCaseResult } from './remote-case-body.ts';
import { CaseRunnerError, type RunnerError } from './runner-error.ts';
import type { ExecutedCase, TestOutcome } from './test-result.ts';
import type { TestPlanCase } from './test-plan.ts';

const caseId = createCaseId('page.test.ts', [], 'runs in a page', null);
const workId = {
    ...createDefaultWorkId(caseId),
    runtimes: [
        { bodyTarget: 'browser-document' as const, dimensions: {}, name: 'page', scenarios: {}, variantId: null }
    ]
};
const testCase: TestPlanCase = {
    bodyOrigin: null,
    workloadParameters: null,
    annotations: { ownership: [], tags: [] },
    controls: { capture: null, duplicateExecution: null, timeoutMilliseconds: null },
    definitionLocations: [ { kind: 'unknown' } ],
    execution: {
        kind: 'body',
        bodyMode: 'builder',
        body() {
            throw new Error('A page test body must not run on the host.');
        }
    },
    id: caseId,
    resourceAttachments: { directResources: [], resourceGraph: [], runtimeGraphs: [] },
    suitePath: [],
    testFamily: 'integration',
    workId
};

const passed: TestOutcome = { kind: 'pass' };
const pageFailure: TestOutcome = {
    kind: 'fail',
    failures: [ { kind: 'body-error', error: { message: 'page failure', name: 'Error', stack: null, thrown: null } } ]
};
const crashError: RunnerError = {
    attributedToAttempt: { index: 0 },
    attributedTo: caseId,
    attributedToWork: workId,
    cause: null,
    diagnostics: [],
    message: 'The page was closed.',
    subtype: 'crash'
};

function completed(outcome: TestOutcome): RemoteCaseResult {
    return { kind: 'completed', outcome, runnerErrors: [] };
}

function respondWith(result: RemoteCaseResult): OpenTestDocument {
    return async function openRespondingDocument() {
        return {
            async runTest() {
                return result;
            }
        };
    };
}

function failCleanupAfter(result: RemoteCaseResult): OpenTestDocument {
    return async function openDocumentWithFailingCleanup(scope, work) {
        scope.cleanup(function closePage() {
            throw new CaseRunnerError('Closing the page failed.', { cause: null, subtype: 'fixture' });
        });
        return await respondWith(result)(scope, work);
    };
}

function optionsWith(openDocument: OpenTestDocument): RunTestCaseOptions {
    return {
        openDocument,
        assertionRecorder: null,
        attempt: { index: 0 },
        benchmarkEnvironment: null,
        controller: new AbortController(),
        interruption: null,
        async onBenchmarkUpdate() {
            return undefined;
        },
        async onPropertyUpdate() {
            return undefined;
        },
        propertyRun: { seed: 7n, projectRoot: null },
        runtimePolicy: null,
        seed: 7n
    };
}

async function execute(options: RunTestCaseOptions): Promise<ExecutedCase> {
    return await runTestCase(testCase, createDeterministicClock({ initialUnixEpochMicroseconds: 0n }), options);
}

function describeResult(executed: ExecutedCase): unknown {
    return {
        outcome: executed.result.outcome,
        verdict: executed.result.verdict,
        runnerErrors: executed.runnerErrors.map(function describeError(error) {
            return `${error.subtype}: ${error.message}`;
        })
    };
}

const pagePassed = completed(passed);
const pageFailed = completed(pageFailure);
const pageLost: RemoteCaseResult = { kind: 'crashed', runnerErrors: [ crashError ] };
const cleanupError = 'fixture: Closing the page failed.';

export const testNode = suite('Document case', [
    table({
        title: 'reports',
        cases: [
            {
                description: 'a passing page test',
                openDocument: respondWith(pagePassed),
                expected: { outcome: passed, verdict: 'pass', runnerErrors: [] }
            },
            {
                description: 'a failing page test',
                openDocument: respondWith(pageFailed),
                expected: { outcome: pageFailure, verdict: 'fail', runnerErrors: [] }
            },
            {
                description: 'a lost page',
                openDocument: respondWith(pageLost),
                expected: { outcome: null, verdict: 'crashed', runnerErrors: [ 'crash: The page was closed.' ] }
            },
            {
                description: 'a page failure when closing the page fails too',
                openDocument: failCleanupAfter(pageFailed),
                expected: { outcome: pageFailure, verdict: 'fail', runnerErrors: [ cleanupError ] }
            },
            {
                description: 'a lost page when closing it fails too',
                openDocument: failCleanupAfter(pageLost),
                expected: {
                    outcome: null,
                    verdict: 'crashed',
                    runnerErrors: [ 'crash: The page was closed.', cleanupError ]
                }
            },
            {
                description: 'a passing page test as inconclusive when closing the page fails',
                openDocument: failCleanupAfter(pagePassed),
                expected: {
                    outcome: { kind: 'inconclusive', reason: 'Closing the page failed.' },
                    verdict: 'inconclusive',
                    runnerErrors: [ cleanupError ]
                }
            },
            {
                description: 'a page that cannot be opened',
                async openDocument() {
                    throw new CaseRunnerError('The browser did not start.', { cause: null, subtype: 'fixture' });
                },
                expected: {
                    outcome: { kind: 'inconclusive', reason: 'The browser did not start.' },
                    verdict: 'inconclusive',
                    runnerErrors: [ 'fixture: The browser did not start.' ]
                }
            }
        ],
        async test(scope) {
            const { openDocument, expected } = scope.parameters;
            const executed = await execute(optionsWith(openDocument));
            scope.assert.deepEqual(describeResult(executed), expected);
            return scope.assert.collect();
        }
    }),
    test('asks the page for exactly this work, attempt and seed', async function (scope) {
        const requests: DocumentTestRequest[] = [];
        await execute(optionsWith(async function openRecordingDocument() {
            return {
                async runTest(request) {
                    requests.push(request);
                    return pagePassed;
                }
            };
        }));
        scope.assert.deepEqual(requests, [ { attempt: { index: 0 }, seed: 7n, work: workId } ]);
        return scope.assert.collect();
    }),
    test('closes the page after its test settled', async function (scope) {
        const events: string[] = [];
        await execute(optionsWith(async function openRecordingDocument(host) {
            host.cleanup(function closePage() {
                events.push('page closed');
            });
            return {
                async runTest() {
                    events.push('test settled');
                    return pagePassed;
                }
            };
        }));
        scope.assert.deepEqual(events, [ 'test settled', 'page closed' ]);
        return scope.assert.collect();
    }),
    test('tells the page when the host aborts', async function (scope) {
        const options = optionsWith(async function openAbortedDocument() {
            return {
                async runTest(_request, signal) {
                    options.controller.abort();
                    return completed(signal.aborted ? pageFailure : passed);
                }
            };
        });
        const executed = await execute(options);
        scope.assert.equal(executed.result.verdict, 'fail');
        return scope.assert.collect();
    }),
    test('stops waiting for a page that ignores the hard timeout', async function (scope) {
        const stuck = Promise.withResolvers<RemoteCaseResult>();
        const executed = await execute({
            ...optionsWith(async function openStuckDocument() {
                return {
                    async runTest() {
                        return await stuck.promise;
                    }
                };
            }),
            interruption: Promise.resolve(createTerminalCase(testCase, 'crashed', 5, null))
        });
        stuck.resolve(pagePassed);
        scope.assert.equal(executed.result.verdict, 'crashed');
        return scope.assert.collect();
    })
]);
