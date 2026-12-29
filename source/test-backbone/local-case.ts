import type { AssertionRecorder } from './assertion-recorder.ts';
import { createBenchmarkAttempt } from './benchmark-attempt.ts';
import { createBodyOutcome } from './body-outcome.ts';
import type { ExecutedBody } from './body-result.ts';
import { runCaseBody } from './case-body.ts';
import type { RunTestCaseOptions } from './case-execution-context.ts';
import { createCaseInterruption } from './case-interruption.ts';
import type { TestPlanCase, TestPlanCaseExecution } from './test-plan.ts';
import {
    singleAttemptResult,
    verdictFromOutcome,
    type ExecutedCase,
    type PerTestResult,
    type TestOutcome
} from './test-result.ts';

type CompletedCaseOutcome = Pick<PerTestResult, 'outcome' | 'verdict'> & {
    readonly attemptOutcome: TestOutcome | null;
};

function completedTerminalOutcome(
    outcome: TestOutcome | null,
    terminal: PerTestResult,
    hasLateFailures: boolean
): CompletedCaseOutcome {
    if (outcome === null || outcome.kind === 'pass') {
        return { outcome: terminal.outcome, attemptOutcome: terminal.outcome, verdict: terminal.verdict };
    }
    if (hasLateFailures) {
        return { outcome: terminal.outcome, attemptOutcome: outcome, verdict: terminal.verdict };
    }
    return { outcome, attemptOutcome: outcome, verdict: verdictFromOutcome(outcome) };
}

function completedCaseOutcome(
    recorder: AssertionRecorder,
    body: ExecutedBody,
    terminal: ExecutedCase | null,
    generated: boolean
): CompletedCaseOutcome {
    const outcome = createBodyOutcome(recorder, body, terminal !== null || generated);
    if (terminal === null) {
        return {
            outcome,
            attemptOutcome: outcome,
            verdict: outcome === null ? 'runtime-policy' : verdictFromOutcome(outcome)
        };
    }
    return completedTerminalOutcome(outcome, terminal.result, recorder.lateFailures().length > 0);
}

function caseBodyMode(execution: TestPlanCaseExecution): string {
    if (execution.kind !== 'body') {
        throw new TypeError('Referenced body was not admitted before case execution.');
    }
    return execution.bodyMode;
}

export async function executeLocalCase(
    testCase: TestPlanCase,
    options: RunTestCaseOptions,
    recorder: AssertionRecorder,
    elapsed: () => number
): Promise<ExecutedCase> {
    const execution = {
        recorder,
        benchmark: createBenchmarkAttempt(testCase, options.onBenchmarkUpdate, options.benchmarkEnvironment),
        interruption: createCaseInterruption(options.interruption, recorder)
    };
    const completed = await runCaseBody(testCase, execution.recorder, {
        ...options,
        interruption: execution.interruption
    }, execution.benchmark);
    recorder.close('settled');
    const executedBody = { ...completed, runnerErrors: [ ...completed.runnerErrors, ...execution.benchmark.errors() ] };
    const { attemptOutcome, ...completion } = completedCaseOutcome(
        execution.recorder,
        executedBody,
        execution.interruption.result(),
        caseBodyMode(testCase.execution) === 'benchmark'
    );
    const durationMicroseconds = elapsed();
    const result = singleAttemptResult(
        {
            property: caseBodyMode(testCase.execution) === 'property'
                ? { invocations: execution.recorder.propertyEvidence() }
                : null,
            benchmark: execution.interruption.result()?.result.benchmark ?? execution.benchmark.result(),
            definitionLocations: testCase.definitionLocations,
            id: testCase.id,
            ...completion,
            workId: testCase.workId,
            durationMicroseconds
        },
        { index: 0 }
    );

    return {
        result: { ...result, attempts: [ { ...result.attempts[0], outcome: attemptOutcome } ] },
        runnerErrors: executedBody.runnerErrors,
        durationMicroseconds
    };
}
