import type { Clock } from '@enormora/clock';
import { withAssertionSettlement } from '../test-backbone/assertion-lifetime.ts';
import type { AssertionRecorder } from '../test-backbone/assertion-recorder.ts';
import {
    createInconclusiveCaseResult,
    createTerminalCase,
    isCancelledCompletion,
    resultWithTimeoutFailure
} from '../test-backbone/case-completion.ts';
import { createCaseAssertionRecorder, runTestCase } from '../test-backbone/case-execution.ts';
import type { AttemptId } from '../test-backbone/identity.ts';
import { withLateAssertionDelivery } from '../test-backbone/late-assertion-delivery.ts';
import { retainLateAssertionFailures } from '../test-backbone/late-assertion-result.ts';
import type { TestPlanCase } from '../test-backbone/test-plan.ts';
import type { ExecutedCase } from '../test-backbone/test-result.ts';

const microsecondsPerMillisecond = 1000;

export type PageTestBody = {
    readonly attempt: AttemptId;
    readonly onCrash: (endTest: () => void) => void;
    readonly seed: bigint;
    readonly signal: AbortSignal;
    readonly testCase: TestPlanCase;
    readonly timeoutMilliseconds: number | null;
    readonly wallClock: Clock;
};

type Deadline = {
    readonly end: (executed: ExecutedCase) => ExecutedCase;
};

async function ignoreProgress(): Promise<void> {
    return undefined;
}

const unlimited: Deadline = {
    end(executed) {
        return executed;
    }
};

function startDeadline(milliseconds: number, controller: AbortController, wallClock: Clock): Deadline {
    let timedOut = false;
    const timer = wallClock.setTimeout(function abortTimedOutTest() {
        timedOut = true;
        controller.abort();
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

async function runWithDeadline(
    body: PageTestBody,
    controller: AbortController,
    recorder: AssertionRecorder
): Promise<ExecutedCase> {
    const deadline = body.timeoutMilliseconds === null
        ? unlimited
        : startDeadline(body.timeoutMilliseconds, controller, body.wallClock);
    const completion = Promise.withResolvers<ExecutedCase>();
    const startedAtMicroseconds = Number(body.wallClock.currentMonotonicMicroseconds);
    body.onCrash(function endCrashedTest() {
        controller.abort();
        completion.resolve(crashedCase(
            body.testCase,
            Number(body.wallClock.currentMonotonicMicroseconds) - startedAtMicroseconds
        ));
    });
    const executed = await runTestCase(body.testCase, body.wallClock, {
        assertionRecorder: recorder,
        attempt: body.attempt,
        benchmarkEnvironment: null,
        controller,
        interruption: completion.promise,
        onBenchmarkUpdate: ignoreProgress,
        onPropertyUpdate: ignoreProgress,
        openDocument: null,
        propertyRun: { seed: body.seed, projectRoot: null },
        runtimePolicy: null,
        seed: body.seed
    });
    completion.resolve(executed);
    return deadline.end(executed);
}

async function runPageTestBody(body: PageTestBody, recorder: AssertionRecorder): Promise<ExecutedCase> {
    const controller = new AbortController();
    function cancel(): void {
        controller.abort(body.signal.reason);
    }
    body.signal.addEventListener('abort', cancel, { once: true });
    const executed = await runWithDeadline(body, controller, recorder);
    body.signal.removeEventListener('abort', cancel);
    return body.signal.aborted && isCancelledCompletion(executed.result, controller.signal)
        ? cancelledCase(body.testCase, executed.durationMicroseconds)
        : executed;
}

export async function recordPageTest(body: PageTestBody): Promise<ExecutedCase> {
    return await withAssertionSettlement(async function observeSettlements() {
        return await withLateAssertionDelivery(async function deliverLateAssertions(events) {
            const recorder = createCaseAssertionRecorder(body.testCase, body.attempt);
            const executed = retainLateAssertionFailures(
                await runPageTestBody(body, recorder),
                recorder.lateFailures()
            );
            recorder.close('settled');
            recorder.publish();
            return { ...executed, runnerErrors: [ ...executed.runnerErrors, ...events.seal() ] };
        });
    });
}
