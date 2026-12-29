import type { TestPlanCase } from './test-plan.ts';
import {
    singleAttemptResult,
    verdictFromOutcome,
    type ExecutedCase,
    type PerTestResult,
    type TestFailure
} from './test-result.ts';

type TestFailures = readonly [TestFailure, ...TestFailure[]];

export function createTerminalCase(
    testCase: TestPlanCase,
    verdict: PerTestResult['verdict'],
    durationMicroseconds: number,
    benchmark: PerTestResult['benchmark']
): ExecutedCase {
    return {
        result: singleAttemptResult(
            {
                benchmark: benchmark === null ? null : { ...benchmark, status: 'incomplete' },
                definitionLocations: testCase.definitionLocations,
                id: testCase.id,
                outcome: null,
                verdict,
                workId: testCase.workId,
                durationMicroseconds
            },
            { index: 0 }
        ),
        runnerErrors: [],
        durationMicroseconds
    };
}
export function failCase(
    testCase: Pick<TestPlanCase, 'definitionLocations' | 'id' | 'workId'>,
    failures: TestFailures,
    durationMicroseconds: number,
    benchmark: PerTestResult['benchmark']
): PerTestResult {
    const outcome = {
        failures,
        kind: 'fail'
    } as const;

    return singleAttemptResult(
        {
            benchmark,
            definitionLocations: testCase.definitionLocations,
            id: testCase.id,
            outcome,
            verdict: verdictFromOutcome(outcome),
            workId: testCase.workId,
            durationMicroseconds
        },
        { index: 0 }
    );
}

function timeoutFailure(deadlineMilliseconds: number, elapsedMilliseconds: number): TestFailure {
    return {
        deadlineMilliseconds,
        elapsedMilliseconds,
        kind: 'timeout'
    };
}

export function resultWithTimeoutFailure(
    executedCase: ExecutedCase,
    deadlineMilliseconds: number,
    elapsedMilliseconds: number
): ExecutedCase {
    const failure = timeoutFailure(deadlineMilliseconds, elapsedMilliseconds);
    const { outcome } = executedCase.result;

    if (outcome?.kind === 'fail') {
        return {
            ...executedCase,
            result: {
                ...executedCase.result,
                outcome: {
                    failures: [ ...outcome.failures, failure ],
                    kind: 'fail'
                },
                verdict: 'fail'
            }
        };
    }

    return {
        ...executedCase,
        result: failCase(
            executedCase.result,
            [ failure ],
            executedCase.durationMicroseconds,
            executedCase.result.benchmark
        )
    };
}

export function createInconclusiveCaseResult(
    testCase: TestPlanCase,
    error: unknown,
    durationMicroseconds: number
): PerTestResult {
    const reason = error instanceof Error ? error.message : 'Unknown test execution error.';
    const outcome = {
        kind: 'inconclusive',
        reason: `Test execution failed before producing a result: ${reason}`
    } as const;

    return singleAttemptResult(
        {
            definitionLocations: testCase.definitionLocations,
            id: testCase.id,
            outcome,
            verdict: verdictFromOutcome(outcome),
            workId: testCase.workId,
            durationMicroseconds
        },
        { index: 0 }
    );
}

export function isCancelledCompletion(result: PerTestResult, cancellation: AbortSignal): boolean {
    if (result.outcome?.kind !== 'fail') {
        return result.verdict === 'pass';
    }
    return result.outcome.failures.every(function cancellationFailure(failure) {
        return failure.kind === 'body-error' && failure.error.thrown === cancellation.reason;
    });
}
