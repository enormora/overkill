import type { Clock } from '@enormora/clock';
import {
    createInconclusiveCaseResult,
    createTerminalCase,
    isCancelledCompletion,
    resultWithTimeoutFailure
} from '../test-backbone/case-completion.ts';
import { createSoftTimeoutAbort } from '../test-backbone/soft-timeout.ts';
import type { TestPlanCase } from '../test-backbone/test-plan.ts';
import type { ExecutedCase } from '../test-backbone/test-result.ts';

const microsecondsPerMillisecond = 1000;

type Deadline = {
    readonly end: (executed: ExecutedCase) => ExecutedCase;
};

const unlimited: Deadline = {
    end(executed) {
        return executed;
    }
};

export function startDeadline(
    milliseconds: number | null,
    controller: AbortController,
    wallClock: Clock
): Deadline {
    if (milliseconds === null) {
        return unlimited;
    }
    let timedOut = false;
    const timer = wallClock.setTimeout(function abortTimedOutTest() {
        timedOut = true;
        controller.abort(createSoftTimeoutAbort());
    }, milliseconds);
    return {
        end(executed) {
            wallClock.clearTimeout(timer);
            const elapsedMilliseconds = executed.durationMicroseconds / microsecondsPerMillisecond;
            return executed.result.verdict !== 'crashed' && (timedOut || elapsedMilliseconds >= milliseconds)
                ? resultWithTimeoutFailure(executed, milliseconds, elapsedMilliseconds)
                : executed;
        }
    };
}

export function crashedCase(testCase: TestPlanCase, durationMicroseconds: number): ExecutedCase {
    return createTerminalCase(testCase, 'crashed', durationMicroseconds, null);
}

export function cancelledCase(testCase: TestPlanCase, durationMicroseconds: number): ExecutedCase {
    return {
        result: createInconclusiveCaseResult(testCase, new Error('The test was cancelled.'), durationMicroseconds),
        runnerErrors: [],
        durationMicroseconds
    };
}

export function completeCancelledTest(
    testCase: TestPlanCase,
    executed: ExecutedCase,
    signal: AbortSignal
): ExecutedCase {
    return isCancelledCompletion(executed.result, signal)
        ? cancelledCase(testCase, executed.durationMicroseconds)
        : executed;
}
