import type { TestPlanCase } from '../test-backbone/test-plan.ts';
import type { TimingWindow } from './case-attempt-context.ts';
import { executeCase } from './case-attempt-execution.ts';
import {
    testExecutionWallTimeMicroseconds,
    type ExecutedTestPlan,
    type ExecuteTestPlanCasesInput
} from './execution-case-batch.ts';
import { reportSuiteTransition } from './reporter-event-queue.ts';
import { reportRunnerErrorEvents, unreportedRunnerErrors } from './runner-error-reporting.ts';
import type { PerTestResult, RunnerError } from './run-result.ts';

type SerialCaseExecutionState = {
    readonly currentSuitePath: TestPlanCase['suitePath'];
    readonly perTest: readonly PerTestResult[];
    readonly reportedRunnerErrors: readonly RunnerError[];
    readonly reporterErrors: readonly RunnerError[];
    readonly timingWindows: readonly TimingWindow[];
};

function initialSerialCaseExecutionState(): SerialCaseExecutionState {
    return {
        currentSuitePath: [],
        perTest: [],
        reportedRunnerErrors: [],
        reporterErrors: [],
        timingWindows: []
    };
}

async function executeSerialTestPlanCase(
    input: ExecuteTestPlanCasesInput,
    state: SerialCaseExecutionState,
    testCase: TestPlanCase
): Promise<SerialCaseExecutionState> {
    const suiteErrors = await reportSuiteTransition(
        input.context.reporterDelivery,
        state.currentSuitePath,
        testCase.suitePath
    );
    const { lifecycle } = input.supervision;
    if (lifecycle !== null) {
        await lifecycle.enter(testCase);
    }
    const testRun = await executeCase({
        attempt: 0,
        context: input.context,
        options: input.options,
        supervision: input.supervision,
        testCase
    }, false);

    return {
        currentSuitePath: testCase.suitePath,
        perTest: [ ...state.perTest, testRun.result ],
        reportedRunnerErrors: [ ...state.reportedRunnerErrors, ...testRun.runnerErrors ],
        reporterErrors: [ ...state.reporterErrors, ...suiteErrors, ...testRun.reporterErrors ],
        timingWindows: [ ...state.timingWindows, testRun.executionWindow ]
    };
}

async function serialTestPlanReporterErrors(
    input: ExecuteTestPlanCasesInput,
    state: SerialCaseExecutionState
): Promise<readonly RunnerError[]> {
    const pendingRunnerErrors = unreportedRunnerErrors(input.supervision.runnerErrors, state.reportedRunnerErrors);
    const pendingRunnerErrorNotifications = await reportRunnerErrorEvents(
        input.context.reporterDelivery,
        pendingRunnerErrors
    );

    return [
        ...state.reporterErrors,
        ...input.supervision.runnerErrors,
        ...pendingRunnerErrorNotifications,
        ...await reportSuiteTransition(
            input.context.reporterDelivery,
            state.currentSuitePath,
            []
        )
    ];
}

async function completeSerialCase(input: ExecuteTestPlanCasesInput, state: SerialCaseExecutionState): Promise<boolean> {
    const result = state.perTest.at(-1);
    const { lifecycle } = input.supervision;
    const errors = Array.from(new Set([ ...state.reportedRunnerErrors, ...input.supervision.runnerErrors ]));
    const stopped = lifecycle !== null && result !== undefined &&
        await lifecycle.complete(result, errors) === 'stop';
    if (stopped) {
        input.supervision.stopAcceptingCases();
    }
    return stopped;
}

export async function executeSerialTestPlanCases(input: ExecuteTestPlanCasesInput): Promise<ExecutedTestPlan> {
    let state = initialSerialCaseExecutionState();
    let stoppedByPolicy = false;

    for (const testCase of input.testPlan.cases) {
        if (
            input.context.dependencies.globalErrorObserver.hasFatalError() ||
            !input.supervision.acceptsNewCases()
        ) {
            break;
        }

        state = await executeSerialTestPlanCase(input, state, testCase);
        if (input.supervision.lifecycle !== null) {
            stoppedByPolicy = await completeSerialCase(input, state);
        }
    }

    return {
        stoppedByPolicy,
        perTest: state.perTest,
        reporterErrors: await serialTestPlanReporterErrors(input, state),
        testExecutionWallTimeMicroseconds: testExecutionWallTimeMicroseconds(state.timingWindows)
    };
}
