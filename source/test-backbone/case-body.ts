import type { ExecutedBody } from './body-result.ts';
import { runPropertyCaseBody } from './property-trial.ts';
import {
    prepareCaseArtifacts,
    runCaseBodyWithCancellation,
    runUnderAttemptPolicy,
    testBodyExecutionError
} from './case-policy.ts';
import { builderBodyForAttempt, type BenchmarkAttempt } from './benchmark-attempt.ts';
import {
    bodyResultContext,
    bodyErrorResult,
    completedBody,
    completedThrowingBody,
    failedBody,
    interruptedBody
} from './case-body-execution.ts';
import type { AssertionRecorder } from './assertion-recorder.ts';
import type { CaseExecutionOptions } from './case-execution-context.ts';
import { createTestScopeLifecycle, runThrowingTestBody } from './test-scope-lifecycle.ts';
import type { CaseInterruption } from './case-interruption.ts';
import type { TestPlanCase } from './test-plan.ts';

type CaseBodyOptions = CaseExecutionOptions & { readonly interruption: CaseInterruption; };

async function runBuilderCaseBody(
    testCase: TestPlanCase,
    recorder: AssertionRecorder,
    options: CaseBodyOptions,
    benchmarkAttempt: BenchmarkAttempt
): Promise<ExecutedBody> {
    const lifecycle = createTestScopeLifecycle(recorder, { seed: options.seed, work: testCase.workId });
    const runBody = async function runUserBody(): Promise<unknown> {
        return await lifecycle.runBody(
            options.controller.signal,
            function runFamilyBody(scope): ReturnType<typeof runPropertyCaseBody> {
                return runPropertyCaseBody(testCase, {
                    scope,
                    recorder,
                    run: options.propertyRun,
                    onPropertyUpdate: options.onPropertyUpdate,
                    body: builderBodyForAttempt(testCase, benchmarkAttempt, options.attempt, recorder),
                    takeTrialErrors() {
                        return options.runtimePolicy?.takeAttemptErrors(testCase, options.attempt) ?? [];
                    }
                });
            }
        );
    };
    const runAndCleanUp = async function runBodyAndScopeCleanup(): Promise<ExecutedBody> {
        const completion = await options.interruption.run(runBody);
        const preparationErrors = await prepareCaseArtifacts(testCase, options);
        const context = bodyResultContext(
            recorder,
            testCase,
            await lifecycle.finish(options.controller),
            [ ...preparationErrors, ...benchmarkAttempt.cleanupErrors() ]
        );
        if (completion.kind === 'returned') {
            return completedBody({ assertionResult: completion.value, context });
        }
        return completion.kind === 'threw'
            ? failedBody({ context, error: completion.error, testCase })
            : interruptedBody(context);
    };

    return await runUnderAttemptPolicy(testCase, options, runAndCleanUp);
}

async function runThrowingCaseBody(
    testCase: TestPlanCase,
    recorder: AssertionRecorder,
    options: CaseBodyOptions
): Promise<ExecutedBody> {
    const runBody = async function runUserBody(): Promise<void> {
        if (testCase.execution.kind !== 'body' || testCase.execution.bodyMode !== 'throwing') {
            throw new TypeError('Non-throwing test cases do not have throwing bodies.');
        }

        const { body } = testCase.execution;
        if (typeof body !== 'function') {
            throw new TypeError('Throwing implementation was not admitted.');
        }
        await runThrowingTestBody(recorder, options.controller.signal, {
            seed: options.seed,
            work: testCase.workId
        }, body);
    };
    const runAndPrepare = async function runThrowingBodyAndPreparation(): Promise<ExecutedBody> {
        const completion = await options.interruption.run(runBody);
        const preparationErrors = await prepareCaseArtifacts(testCase, options);
        options.controller.abort();
        const context = bodyResultContext(
            recorder,
            testCase,
            { cleanupErrors: preparationErrors, lifecycleFailures: [] },
            []
        );
        if (completion.kind === 'threw') {
            return failedBody({ context, error: completion.error, testCase });
        }
        return completion.kind === 'returned' ? completedThrowingBody(context) : interruptedBody(context);
    };
    return await runUnderAttemptPolicy(testCase, options, runAndPrepare);
}

export async function runCaseBody(
    testCase: TestPlanCase,
    recorder: AssertionRecorder,
    options: CaseBodyOptions,
    benchmarkAttempt: BenchmarkAttempt
): Promise<ExecutedBody> {
    if (testCase.execution.kind !== 'body') {
        throw new TypeError('Skipped test cases do not have executable bodies.');
    }

    const executionError = testBodyExecutionError(testCase);
    if (executionError !== null) {
        return bodyErrorResult({ cleanupErrors: [], contractFailures: [], recorder, runnerErrors: [] }, executionError);
    }

    return await runCaseBodyWithCancellation(testCase, options, async function () {
        return testCase.execution.kind === 'body' && testCase.execution.bodyMode === 'throwing'
            ? await runThrowingCaseBody(testCase, recorder, options)
            : await runBuilderCaseBody(testCase, recorder, options, benchmarkAttempt);
    });
}
