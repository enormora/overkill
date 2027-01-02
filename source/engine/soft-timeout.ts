import { invalidTimeoutControlFailure } from '../test-backbone/case-execution.ts';
import { failCase, resultWithTimeoutFailure } from '../test-backbone/case-completion.ts';
import { createSoftTimeoutAbort, runWithSoftDeadline } from '../test-backbone/soft-timeout.ts';
import type { TestPlanCase } from '../test-backbone/test-plan.ts';
import type { ExecuteTimeoutPolicy } from './execution-supervision-contract.ts';
import type { ExecutionConcurrentCase, ExecutionSupervision } from './execution-supervision-state.ts';
import type { TestFailure } from './run-result.ts';
import { runTestCaseWithPolicy, type ObservedCaseInput } from './supervised-case-body.ts';
import { clearSupervisionTimeout, scheduleSupervisionTimeout } from './supervision-timeout.ts';

const microsecondsPerMillisecond = 1000;

type SoftTimeoutResolution = {
    readonly failure: TestFailure;
    readonly kind: 'failure';
} | {
    readonly kind: 'milliseconds';
    readonly milliseconds: number | null;
};

type SoftTimeoutInput = ObservedCaseInput & {
    readonly supervision: ExecutionSupervision;
    readonly timeoutMilliseconds: number | null;
};

function isPositiveSafeInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function resolveSoftTimeout(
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

async function runCaseBeforeDeadline(
    input: SoftTimeoutInput,
    deadlineMicroseconds: number
): Promise<ExecutionConcurrentCase> {
    const { wallClock } = input.dependencies;
    const endsAtMicroseconds = Number(wallClock.currentMonotonicMicroseconds) + deadlineMicroseconds;
    return await runWithSoftDeadline(function readRemainingMilliseconds() {
        return (endsAtMicroseconds - Number(wallClock.currentMonotonicMicroseconds)) / microsecondsPerMillisecond;
    }, async function runTimedCase() {
        return await runTestCaseWithPolicy(input);
    });
}

export async function runCaseWithSoftTimeout(
    input: SoftTimeoutInput
): Promise<ExecutionConcurrentCase> {
    if (input.timeoutMilliseconds === null) {
        return await runTestCaseWithPolicy(input);
    }

    const timing = { timedOut: false };
    const deadlineMicroseconds = input.timeoutMilliseconds * microsecondsPerMillisecond;
    const softTimeout = scheduleSupervisionTimeout(input.dependencies.wallClock, function abortTimedOutCase() {
        timing.timedOut = true;
        input.controller.abort(createSoftTimeoutAbort());
    }, input.timeoutMilliseconds);
    const executedCase = await runCaseBeforeDeadline(input, deadlineMicroseconds);

    clearSupervisionTimeout(input.dependencies.wallClock, softTimeout);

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

export function invalidTimeoutCase(testCase: TestPlanCase, failure: TestFailure): ExecutionConcurrentCase {
    return {
        result: failCase(testCase, [ failure ], 0, null),
        runnerErrors: [],
        durationMicroseconds: 0
    };
}
