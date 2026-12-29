import type { AssertionRecorder } from './assertion-recorder.ts';
import { bodyResultContext } from './case-body-execution.ts';
import type { RunTestCaseOptions } from './case-execution-context.ts';
import { createCaseInterruption } from './case-interruption.ts';
import { prepareCaseArtifacts, runCaseBodyWithCancellation, runUnderAttemptPolicy } from './case-policy.ts';
import { completeDocumentRequest, executedDocumentCase, type FinishedDocumentRequest } from './document-case-result.ts';
import type { OpenTestDocument } from './remote-case-body.ts';
import type { TestPlanCase } from './test-plan.ts';
import type { ExecutedCase } from './test-result.ts';
import { createTestScopeLifecycle } from './test-scope-lifecycle.ts';

type DocumentCaseOptions = RunTestCaseOptions & {
    readonly openDocument: OpenTestDocument;
    readonly elapsed: () => number;
};

async function requestDocumentTest(
    testCase: TestPlanCase,
    options: DocumentCaseOptions,
    recorder: AssertionRecorder
): Promise<FinishedDocumentRequest> {
    const { attempt, controller, seed } = options;
    const { workId: work } = testCase;
    const lifecycle = createTestScopeLifecycle(recorder, { seed, work });
    const completion = await createCaseInterruption(options.interruption, recorder).run(async function requestTest() {
        const document = await options.openDocument(lifecycle.createScope(controller.signal), work);
        return await document.runTest({ attempt, seed, work }, controller.signal);
    });
    const preparationErrors = await prepareCaseArtifacts(testCase, options);
    return {
        completion,
        context: bodyResultContext(recorder, testCase, await lifecycle.finish(controller), preparationErrors)
    };
}

export async function executeDocumentCase(
    testCase: TestPlanCase,
    options: DocumentCaseOptions,
    recorder: AssertionRecorder
): Promise<ExecutedCase> {
    const completion = await runCaseBodyWithCancellation(testCase, options, async function () {
        return await runUnderAttemptPolicy(testCase, options, async function runAttempt() {
            return completeDocumentRequest(testCase, await requestDocumentTest(testCase, options, recorder));
        });
    });
    recorder.close('settled');
    return executedDocumentCase(testCase, completion, options.elapsed());
}
