import { withDebugAttempt } from './test-debug-context.ts';
import { caseExecutionArtifacts } from './execution-observation.ts';
import type {
    CaseReportingContext,
    ExecuteCaseInput,
    ExecutionCaseDependencies,
    ReportedCase
} from './case-attempt-context.ts';
import { observeCaseBody, type ObservedCaseBody } from './case-body-observation.ts';
import {
    completeCaseWithAsyncLeakPolicy
} from './execution-async-leak-policy.ts';
import { reportTestStart } from './reporter-event-queue.ts';
import { reportRunnerErrorEvents } from './runner-error-reporting.ts';
import type { RunnerError, PerTestResult } from './run-result.ts';
import { retryPolicyAllowsAttempt } from './retry-policy.ts';
import { resourceCheckedAttemptResult, caseResultWithPolicyErrors } from './case-attempt-result.ts';

type ReportTestEndInput = {
    readonly completion: 'final' | 'retry';
    readonly attempt: number;
    readonly result: PerTestResult;
    readonly testCase: ExecuteCaseInput['testCase'];
    readonly durationMicroseconds: number;
};

async function reportTestEnd(
    input: ReportTestEndInput,
    context: CaseReportingContext
): Promise<readonly RunnerError[]> {
    return await context.reporterDelivery.reportEvent({
        completion: input.completion,
        property: input.result.property,
        benchmark: input.result.benchmark,
        attempt: input.attempt,
        artifacts: caseExecutionArtifacts(input.testCase.workId, { index: input.attempt }),
        case: input.testCase.id,
        definitionLocations: input.testCase.definitionLocations,
        kind: 'test-end',
        outcome: input.result.outcome,
        suitePath: input.testCase.suitePath,
        verdict: input.result.verdict,
        durationMicroseconds: input.durationMicroseconds,
        workId: input.testCase.workId
    });
}

function attributeCaseAttempt(input: ExecuteCaseInput, errors: readonly RunnerError[]): readonly RunnerError[] {
    return errors.map(function attributeAttempt(error) {
        return error.attributedToWork === input.testCase.workId && error.attributedToAttempt === null
            ? { ...error, attributedToAttempt: { index: input.attempt } }
            : error;
    });
}

async function executeAttempt(
    input: ExecuteCaseInput,
    started: boolean,
    body: ObservedCaseBody
): Promise<ReportedCase> {
    const startErrors = started ? [] : await reportTestStart(
        input.testCase,
        input.attempt,
        input.context.reporterDelivery
    );
    const { endedAtMicroseconds, leakCheckedCase, startedAtMicroseconds } = await body.run();
    const caseRunnerErrors = attributeCaseAttempt(input, [
        ...input.context.dependencies.globalErrorObserver.takeErrors(),
        ...leakCheckedCase.executedCase.runnerErrors,
        ...leakCheckedCase.runnerErrors
    ]);

    for (const runnerError of caseRunnerErrors) {
        input.supervision.recordRunnerError(runnerError);
    }

    const runnerErrorNotificationErrors = await reportRunnerErrorEvents(
        input.context.reporterDelivery,
        caseRunnerErrors
    );
    return {
        executionWindow: { endedAtMicroseconds, startedAtMicroseconds },
        reporterErrors: [ ...startErrors, ...runnerErrorNotificationErrors ],
        runnerErrors: caseRunnerErrors,
        result: await resourceCheckedAttemptResult(leakCheckedCase.executedCase.result, input)
    };
}

export function acceptsAnotherAttempt(input: ExecuteCaseInput): boolean {
    return !input.context.dependencies.globalErrorObserver.hasFatalError() && input.supervision.acceptsNewCases();
}

function canRetryCase(input: ExecuteCaseInput, executed: ReportedCase): boolean {
    return retryPolicyAllowsAttempt(input.options.retryPolicy, input.attempt + 1, executed.result.outcome) &&
        executed.result.verdict === 'fail' &&
        executed.runnerErrors.length === 0 &&
        acceptsAnotherAttempt(input);
}

async function completionErrors(
    input: ExecuteCaseInput,
    policy: NonNullable<ExecutionCaseDependencies['runtimePolicy']>
): Promise<readonly RunnerError[]> {
    try {
        await policy.completeCase(input.testCase, { index: input.attempt });
        return policy.takeAttemptErrors(input.testCase, { index: input.attempt });
    } catch (error: unknown) {
        return [ {
            attributedTo: input.testCase.id,
            attributedToWork: input.testCase.workId,
            attributedToAttempt: { index: input.attempt },
            cause: error,
            diagnostics: [],
            message: 'Logical case cleanup failed.',
            subtype: 'runtime-policy'
        }, ...policy.takeAttemptErrors(input.testCase, { index: input.attempt }) ];
    }
}

export async function completeLogicalCase(input: ExecuteCaseInput, executed: ReportedCase): Promise<ReportedCase> {
    const policy = input.context.dependencies.runtimePolicy;
    if (policy === null || policy === undefined || input.testCase.execution.kind === 'skip') {
        return executed;
    }
    const errors = attributeCaseAttempt(
        input,
        await completeCaseWithAsyncLeakPolicy({
            dependencies: input.context.dependencies,
            includeActiveResourceLeaks: input.options.execution.mode === 'serial-in-process',
            testCase: input.testCase,
            async complete() {
                return await completionErrors(input, policy);
            }
        })
    );
    for (const error of errors) {
        input.supervision.recordRunnerError(error);
    }
    return {
        ...executed,
        reporterErrors: [
            ...executed.reporterErrors,
            ...await reportRunnerErrorEvents(input.context.reporterDelivery, errors)
        ],
        runnerErrors: [ ...executed.runnerErrors, ...errors ],
        result: caseResultWithPolicyErrors(executed.result, errors)
    };
}

async function finishAttempt(input: ExecuteCaseInput, executed: ReportedCase, retry: boolean): Promise<ReportedCase> {
    const completed = executed;
    return {
        ...completed,
        reporterErrors: [
            ...completed.reporterErrors,
            ...await reportTestEnd({
                attempt: input.attempt,
                completion: retry ? 'retry' : 'final',
                durationMicroseconds: completed.result.durationMicroseconds,
                result: completed.result,
                testCase: input.testCase
            }, input.context)
        ]
    };
}

type CompletedAttempt = { readonly retry: boolean; readonly completed: ReportedCase; };

export async function runCompleteAttempt(input: ExecuteCaseInput, started: boolean): Promise<CompletedAttempt> {
    const body = observeCaseBody(input);
    const observed = await withDebugAttempt(input, async function runAttempt() {
        const executed = body.retainLateFailures(
            await executeAttempt(input, started, body)
        );
        const retryAllowed = canRetryCase(input, executed);
        const attemptResult = retryAllowed
            ? executed
            : await completeLogicalCase(input, executed);
        return { retry: retryAllowed, completed: attemptResult };
    }, function result(value) {
        return value.completed.result;
    });
    let attempt = body.retainLateFailures(observed.completed);
    const willRetry = observed.retry && canRetryCase(input, attempt);
    const hasRetry = observed.retry;
    if (hasRetry && !willRetry) {
        attempt = body.retainLateFailures(await completeLogicalCase(input, attempt));
    }
    body.publish();
    return { retry: willRetry, completed: await finishAttempt(input, attempt, willRetry) };
}
