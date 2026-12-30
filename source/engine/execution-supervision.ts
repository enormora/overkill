import {
    invalidTimeoutControlFailure,
    runTestCase,
    withCaseAssertionRecorder
} from '../test-backbone/case-execution.ts';
import type { AssertionRecorder } from '../test-backbone/assertion-recorder.ts';
import {
    createInconclusiveCaseResult,
    createTerminalCase,
    failCase,
    isCancelledCompletion,
    resultWithTimeoutFailure
} from '../test-backbone/case-completion.ts';
import { workIdentityKey } from '../test-backbone/identity.ts';
import type { TestPlanCase } from '../test-backbone/test-plan.ts';
import type { TestFailure } from './run-result.ts';
import {
    completeActiveCasesAfterGlobalError,
    completeActiveCasesWithCrash
} from './active-case-completion.ts';
import type { ExecuteTimeoutPolicy } from './execution-supervision-contract.ts';
import {
    createExecutionSupervision as createExecutionSupervisionState,
    createBenchmarkState,
    createCaseCompletion,
    scheduleSupervisionTimeout,
    clearSupervisionTimeout,
    type ActiveCase as SupervisedActiveCase,
    type ExecutionConcurrentCase,
    type ExecutionSupervision as ExecutionSupervisionState
} from './execution-supervision-state.ts';
import { runTestCaseWithPolicy, type CaseAttemptInput, type ObservedCaseInput } from './supervised-case-body.ts';

const microsecondsPerMillisecond = 1000;

export type ConcurrentCase = ExecutionConcurrentCase;
export type ExecutionSupervision = ExecutionSupervisionState;

type SoftTimeoutResolution = {
    readonly failure: TestFailure;
    readonly kind: 'failure';
} | {
    readonly kind: 'milliseconds';
    readonly milliseconds: number | null;
};

type CaseExecutionInput = CaseAttemptInput & {
    readonly supervision: ExecutionSupervision;
    readonly timeoutPolicy: ExecuteTimeoutPolicy | null | undefined;
};

type ActiveCaseInput = CaseExecutionInput & ObservedCaseInput;

type CaseBodyInput = ActiveCaseInput & {
    readonly activeCase: SupervisedActiveCase;
    readonly timeoutMilliseconds: number | null;
};

export const createExecutionSupervision: () => ExecutionSupervision = createExecutionSupervisionState;

function isPositiveSafeInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function resolveSoftTimeout(
    testCase: TestPlanCase,
    policy: ExecuteTimeoutPolicy | null | undefined
): SoftTimeoutResolution {
    if (policy === null || policy === undefined) {
        return { kind: 'milliseconds', milliseconds: null };
    }

    const controlTimeout = testCase.controls.timeoutMilliseconds;

    if (controlTimeout === null) {
        return { kind: 'milliseconds', milliseconds: policy.timeoutMilliseconds };
    }

    if (isPositiveSafeInteger(controlTimeout) && controlTimeout <= policy.timeoutMilliseconds) {
        return { kind: 'milliseconds', milliseconds: controlTimeout };
    }

    return {
        failure: invalidTimeoutControlFailure(
            controlTimeout,
            `positive safe integer <= ${policy.timeoutMilliseconds}`
        ),
        kind: 'failure'
    };
}

async function runCaseWithSoftTimeout(
    input: CaseBodyInput
): Promise<ConcurrentCase> {
    if (input.timeoutMilliseconds === null) {
        return await runTestCaseWithPolicy(input);
    }

    const timing = { timedOut: false };
    const softTimeout = scheduleSupervisionTimeout(input.dependencies.wallClock, function abortTimedOutCase() {
        timing.timedOut = true;
        input.controller.abort();
    }, input.timeoutMilliseconds);
    const executedCase = await runTestCaseWithPolicy(input);

    clearSupervisionTimeout(input.dependencies.wallClock, softTimeout);

    const deadlineMicroseconds = input.timeoutMilliseconds * microsecondsPerMillisecond;

    if (
        !input.supervision.hasTerminalError() &&
        (timing.timedOut || executedCase.durationMicroseconds >= deadlineMicroseconds)
    ) {
        return resultWithTimeoutFailure(
            executedCase,
            input.timeoutMilliseconds,
            executedCase.durationMicroseconds / microsecondsPerMillisecond
        );
    }

    return executedCase;
}

function invalidTimeoutCase(testCase: TestPlanCase, failure: TestFailure): ConcurrentCase {
    return {
        result: failCase(testCase, [ failure ], 0, null),
        runnerErrors: [],
        durationMicroseconds: 0
    };
}

function registerActiveCase(input: ActiveCaseInput): SupervisedActiveCase {
    const key = workIdentityKey(input.testCase.workId);
    const startedAtMicroseconds = Number(input.dependencies.wallClock.currentMonotonicMicroseconds);
    const hardTimeout = input.timeoutPolicy === null || input.timeoutPolicy === undefined
        ? null
        : scheduleSupervisionTimeout(input.dependencies.wallClock, function hardTimeoutActiveCases() {
            completeActiveCasesWithCrash(input.supervision, input.dependencies);
        }, input.timeoutPolicy.hardTimeoutMilliseconds);
    const activeCase: SupervisedActiveCase = {
        benchmark: input.benchmark,
        attempt: input.attempt,
        completion: input.completion,
        controller: input.controller,
        hardTimeout,
        closeAssertionRecording() {
            input.assertionRecorder.close('interrupted');
        },
        startedAtMicroseconds,
        testCase: input.testCase
    };

    input.supervision.addActiveCase(key, activeCase);

    return activeCase;
}

function completeFinishedActiveCase(input: CaseBodyInput, executedCase: ConcurrentCase): void {
    const key = workIdentityKey(input.testCase.workId);

    if (input.supervision.activeCases.get(key) === input.activeCase) {
        input.supervision.removeActiveCase(key);
        clearSupervisionTimeout(input.dependencies.wallClock, input.activeCase.hardTimeout);
        input.completion.complete(executedCase);
    }
}

function cancelledCaseResult(input: CaseBodyInput, executed: ConcurrentCase): ConcurrentCase {
    if (!input.supervision.wasCancelled() || !isCancelledCompletion(executed.result, input.controller.signal)) {
        return executed;
    }
    return {
        ...executed,
        result: createInconclusiveCaseResult(
            input.testCase,
            new Error('Family execution was cancelled.'),
            executed.durationMicroseconds
        )
    };
}

async function runCaseBodyUnderSupervision(input: CaseBodyInput): Promise<ConcurrentCase> {
    const removeFatalHandler = input.dependencies.globalErrorObserver.onFatalError(function completeCrashedCases() {
        completeActiveCasesAfterGlobalError(input.supervision, input.dependencies);
    });

    try {
        const executedCase = cancelledCaseResult(input, await runCaseWithSoftTimeout(input));
        completeFinishedActiveCase(input, executedCase);
        return executedCase;
    } catch (error: unknown) {
        const durationMicroseconds = Number(input.dependencies.wallClock.currentMonotonicMicroseconds) -
            input.activeCase.startedAtMicroseconds;
        const fallbackCase = {
            result: createInconclusiveCaseResult(input.testCase, error, durationMicroseconds),
            runnerErrors: [],
            durationMicroseconds
        };

        completeFinishedActiveCase(input, fallbackCase);
        return fallbackCase;
    } finally {
        removeFatalHandler();
    }
}

function registerCaseBodyInput(input: ActiveCaseInput, timeoutMilliseconds: number | null): CaseBodyInput {
    return {
        ...input,
        activeCase: registerActiveCase(input),
        timeoutMilliseconds
    };
}

export async function executeCaseBody(
    input: CaseExecutionInput,
    assertionRecorder: AssertionRecorder | null = null
): Promise<ConcurrentCase> {
    if (input.dependencies.globalErrorObserver.hasFatalError() || !input.supervision.acceptsNewCases()) {
        return createTerminalCase(input.testCase, input.supervision.closedBoundaryVerdict(), 0, null);
    }
    if (input.testCase.execution.kind === 'skip') {
        return await runTestCase(input.testCase, input.dependencies.wallClock);
    }

    const timeoutResolution = resolveSoftTimeout(input.testCase, input.timeoutPolicy);

    if (timeoutResolution.kind === 'failure') {
        return invalidTimeoutCase(input.testCase, timeoutResolution.failure);
    }

    return await withCaseAssertionRecorder(
        input.testCase,
        input.attempt,
        assertionRecorder,
        async function run(recorder) {
            return await runCaseBodyUnderSupervision(registerCaseBodyInput({
                ...input,
                assertionRecorder: recorder,
                benchmark: createBenchmarkState(),
                completion: createCaseCompletion(),
                controller: new AbortController()
            }, timeoutResolution.milliseconds));
        }
    );
}
