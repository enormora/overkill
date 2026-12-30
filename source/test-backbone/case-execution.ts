import type { Clock } from '@enormora/clock';
import { createAssertionRecorder, type AssertionRecorder } from './assertion-recorder.ts';
import type { RunTestCaseOptions } from './case-execution-context.ts';
import { executeDocumentCase } from './document-case.ts';
import { executeLocalCase } from './local-case.ts';
import type { TestPlanCase } from './test-plan.ts';
import {
    singleAttemptResult,
    verdictFromOutcome,
    type ExecutedCase,
    type TestContractFailure,
    type TestOutcome
} from './test-result.ts';

function defaultRunTestCaseOptions(): RunTestCaseOptions {
    const controller = new AbortController();

    return {
        seed: 0n,
        async onPropertyUpdate() {
            return undefined;
        },
        async onBenchmarkUpdate() {
            return undefined;
        },
        propertyRun: { seed: 0n, projectRoot: null },
        benchmarkEnvironment: null,
        attempt: { index: 0 },
        controller,
        runtimePolicy: null,
        openDocument: null,
        interruption: null,
        assertionRecorder: null
    };
}

export function invalidTimeoutControlFailure(actual: unknown, expected: string): TestContractFailure {
    return {
        actual,
        code: 'invalid-timeout-control',
        expected,
        kind: 'test-contract',
        summary: 'Timeout control must be a positive safe integer within the profile soft timeout.'
    };
}

function skippedCase(
    testCase: TestPlanCase,
    reason: Extract<TestOutcome, { readonly kind: 'skip'; }>['reason'],
    durationMicroseconds: number
): ExecutedCase {
    const outcome: TestOutcome = { kind: 'skip', reason };

    return {
        result: singleAttemptResult(
            {
                definitionLocations: testCase.definitionLocations,
                id: testCase.id,
                outcome,
                verdict: verdictFromOutcome(outcome),
                workId: testCase.workId,
                durationMicroseconds
            },
            { index: 0 }
        ),
        runnerErrors: [],
        durationMicroseconds
    };
}

export function createCaseAssertionRecorder(
    testCase: TestPlanCase,
    attempt: RunTestCaseOptions['attempt']
): AssertionRecorder {
    return createAssertionRecorder({ case: testCase.id, work: testCase.workId, attempt, trial: null });
}

export async function withCaseAssertionRecorder<Value>(
    testCase: TestPlanCase,
    attempt: RunTestCaseOptions['attempt'],
    recorder: AssertionRecorder | null,
    run: (active: AssertionRecorder) => Promise<Value>
): Promise<Value> {
    if (recorder !== null) {
        return await run(recorder);
    }
    const owned = createCaseAssertionRecorder(testCase, attempt);
    try {
        return await run(owned);
    } finally {
        owned.close('settled');
        owned.publish();
    }
}

export async function runTestCase(
    testCase: TestPlanCase,
    wallClock: Clock,
    options: RunTestCaseOptions = defaultRunTestCaseOptions()
): Promise<ExecutedCase> {
    const startedAtMicroseconds = Number(wallClock.currentMonotonicMicroseconds);
    function elapsed(): number {
        return Number(wallClock.currentMonotonicMicroseconds) - startedAtMicroseconds;
    }

    if (testCase.execution.kind === 'skip') {
        return skippedCase(testCase, testCase.execution.reason, elapsed());
    }

    return await withCaseAssertionRecorder(
        testCase,
        options.attempt,
        options.assertionRecorder,
        async function run(recorder) {
            return options.openDocument === null
                ? await executeLocalCase(testCase, options, recorder, elapsed)
                : await executeDocumentCase(
                    testCase,
                    { ...options, elapsed, openDocument: options.openDocument },
                    recorder
                );
        }
    );
}
