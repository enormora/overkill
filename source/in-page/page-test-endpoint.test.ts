import { suite, table, test } from '@overkill-dev/test';
import { createCaseId, createDefaultWorkId, type WorkId } from '../test-backbone/identity.ts';
import { pageLeakDiagnostics } from '../test-backbone/leak-diagnostics.ts';
import type { DocumentTestRequest } from '../test-backbone/remote-case-body.ts';
import type { TestPlan } from '../test-backbone/test-plan.ts';
import { singleAttemptResult, type TestOutcome } from '../test-backbone/test-result.ts';
import { createTestEngine } from '../test-support/create-test-engine.ts';
import { encodeDocumentTestRequest } from './document-test-request.ts';
import { createPageTestEndpoint, type PageTestEndpoint } from './page-test-endpoint.ts';
import type { PageTestRequest, RunPageTest } from './page-test-runner.ts';

const work = createDefaultWorkId(createCaseId('page.test.ts', [], 'runs in a page', null));
const request: DocumentTestRequest = { attempt: { index: 1 }, seed: 9_007_199_254_740_993n, work };
const passed: TestOutcome = { kind: 'pass' };

async function loadOtherPlan(): Promise<TestPlan> {
    const engine = createTestEngine();
    return engine.createTestPlan(engine.createRoot({
        annotations: {},
        children: [ engine.createSkippedTestCase({
            annotations: {},
            controls: {},
            definitionLocations: [ { kind: 'unknown' } ],
            reason: 'not used',
            title: 'other test'
        }) ],
        controls: {},
        title: 'page'
    }));
}

function finishWith(outcome: TestOutcome | null): RunPageTest {
    return async function finishPageTest() {
        const { cases } = await loadOtherPlan();
        const [ { definitionLocations, id, workId } ] = cases;
        const result = singleAttemptResult(
            { definitionLocations, durationMicroseconds: 0, id, outcome, verdict: 'crashed', workId },
            { index: 0 }
        );
        return {
            executed: { durationMicroseconds: 0, result, runnerErrors: [] },
            leakDiagnostics: pageLeakDiagnostics
        };
    };
}

type RecordingRunner = { readonly requests: readonly PageTestRequest[]; readonly runPageTest: RunPageTest; };

function createRecordingRunner(): RecordingRunner {
    const requests: PageTestRequest[] = [];
    return {
        requests,
        async runPageTest(pageRequest) {
            requests.push(pageRequest);
            return await finishWith(passed)(pageRequest);
        }
    };
}

async function replyFrom(endpoint: PageTestEndpoint, requested: DocumentTestRequest): Promise<unknown> {
    return JSON.parse(await endpoint.runTest(encodeDocumentTestRequest(requested)));
}

function loaderReply(expectedWork: WorkId, message: string, cause: string): unknown {
    return {
        attempt: request.attempt,
        result: {
            kind: 'completed',
            outcome: { kind: 'inconclusive', reason: message },
            runnerErrors: [ {
                attributedTo: structuredClone(expectedWork.case),
                attributedToAttempt: { ...request.attempt },
                attributedToWork: structuredClone(expectedWork),
                cause: { entries: [], kind: 'error', message: cause, name: 'TypeError', truncation: null },
                diagnostics: [],
                message,
                subtype: 'loader'
            } ]
        },
        work: expectedWork
    };
}

const finishedTests = [
    { title: 'a passing test', outcome: passed, result: { kind: 'completed', outcome: passed, runnerErrors: [] } },
    { title: 'a crashed test', outcome: null, result: { kind: 'crashed', runnerErrors: [] } }
] as const;

export const testNode = suite('Page test endpoint', [
    table({
        title: 'replies with the result of',
        cases: finishedTests,
        caseTitle({ title }) {
            return title;
        },
        async test(scope) {
            const { outcome, result } = scope.parameters;
            const endpoint = createPageTestEndpoint({ loadPlan: loadOtherPlan, runPageTest: finishWith(outcome) });
            const reply = await replyFrom(endpoint, request);
            scope.assert.deepEqual<unknown, unknown>(reply, { attempt: request.attempt, result, work });
            return scope.assert.collect();
        }
    }),
    test('runs the requested attempt with its exact seed and leaves the deadline to the host', async function (scope) {
        const { requests, runPageTest } = createRecordingRunner();
        await replyFrom(createPageTestEndpoint({ loadPlan: loadOtherPlan, runPageTest }), request);
        const received = requests.map(function readRequest({ attempt, seed, timeoutMilliseconds, work: requested }) {
            return { attempt, seed, timeoutMilliseconds, work: requested };
        });
        scope.assert.deepEqual(received, [ { ...request, timeoutMilliseconds: null } ]);
        return scope.assert.collect();
    }),
    test('cancels the running test', async function (scope) {
        const { requests, runPageTest } = createRecordingRunner();
        const endpoint = createPageTestEndpoint({ loadPlan: loadOtherPlan, runPageTest });
        await replyFrom(endpoint, request);
        endpoint.cancelTest();
        scope.assert.equal(requests[0]?.signal.aborted, true);
        return scope.assert.collect();
    }),
    test('replies with a loader error when the test file cannot be loaded', async function (scope) {
        const endpoint = createPageTestEndpoint({
            async loadPlan(file) {
                throw new TypeError(`No module ${file}`);
            },
            runPageTest: finishWith(passed)
        });
        scope.assert.deepEqual(
            await replyFrom(endpoint, request),
            loaderReply(work, 'The page could not load the test: No module page.test.ts', 'No module page.test.ts')
        );
        return scope.assert.collect();
    }),
    test('replies with a loader error for a test without a file', async function (scope) {
        const endpoint = createPageTestEndpoint({ loadPlan: loadOtherPlan, runPageTest: finishWith(passed) });
        const localWork = createDefaultWorkId(createCaseId(null, [], 'local', null));
        scope.assert.deepEqual(
            await replyFrom(endpoint, { ...request, work: localWork }),
            loaderReply(
                localWork,
                'The page could not load the test: The test "local" has no file.',
                'The test "local" has no file.'
            )
        );
        return scope.assert.collect();
    })
]);
