import type { RunTestCaseOptions } from '../test-backbone/case-execution-context.ts';
import { runTestCase } from '../test-backbone/case-execution.ts';
import { documentOpenerFor } from '../test-backbone/document-opener.ts';
import type { AttemptId } from '../test-backbone/identity.ts';
import type { TestPlanCase } from '../test-backbone/test-plan.ts';
import { isCaseRuntimePolicyError } from './execution-global-error-observer.ts';
import type { ExecutionSupervisionDependencies } from './execution-supervision-contract.ts';
import type {
    BenchmarkState,
    CaseCompletion,
    ExecutionConcurrentCase
} from './execution-supervision-state.ts';
import type { RunnerError } from './run-result.ts';

export type CaseAttemptInput = {
    readonly seed: bigint;
    readonly propertyRun: RunTestCaseOptions['propertyRun'];
    readonly onPropertyUpdate: RunTestCaseOptions['onPropertyUpdate'];
    readonly onBenchmarkUpdate: RunTestCaseOptions['onBenchmarkUpdate'];
    readonly attempt: AttemptId;
    readonly dependencies: ExecutionSupervisionDependencies;
    readonly testCase: TestPlanCase;
};

export type ObservedCaseInput = CaseAttemptInput & {
    readonly assertionRecorder: NonNullable<RunTestCaseOptions['assertionRecorder']>;
    readonly benchmark: BenchmarkState;
    readonly completion: CaseCompletion;
    readonly controller: AbortController;
};

function casePolicyResult(
    executedCase: ExecutionConcurrentCase,
    errors: readonly RunnerError[]
): ExecutionConcurrentCase {
    const hasCasePolicyError = executedCase.runnerErrors.some(isCaseRuntimePolicyError);

    const hasNoErrors = errors.length === 0;
    if (hasNoErrors && !hasCasePolicyError) {
        return executedCase;
    }

    return {
        ...executedCase,
        result: { ...executedCase.result, outcome: null, verdict: 'runtime-policy' },
        runnerErrors: [ ...executedCase.runnerErrors, ...errors ]
    };
}

export async function runTestCaseWithPolicy(input: ObservedCaseInput): Promise<ExecutionConcurrentCase> {
    const executedCase = await runTestCase(input.testCase, input.dependencies.wallClock, {
        seed: input.seed,
        async onBenchmarkUpdate(result) {
            input.benchmark.write(result);
            await input.onBenchmarkUpdate(result);
        },
        onPropertyUpdate: input.onPropertyUpdate,
        propertyRun: input.propertyRun,
        benchmarkEnvironment: input.dependencies.benchmarkEnvironment,
        attempt: input.attempt,
        controller: input.controller,
        runtimePolicy: input.dependencies.runtimePolicy ?? null,
        openDocument: documentOpenerFor(input.testCase),
        interruption: input.completion.promise,
        assertionRecorder: input.assertionRecorder
    });

    return casePolicyResult(
        executedCase,
        input.dependencies.runtimePolicy?.takeAttemptErrors(input.testCase, input.attempt) ?? []
    );
}
