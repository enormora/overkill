import { leakDiagnosticsForPlan } from '../test-backbone/leak-diagnostics.ts';
import type { TestPlan } from '../test-backbone/test-plan.ts';
import type { NormalizedExecuteOptions } from './execution-options.ts';
import type { PreparedExecution } from './execution-preparation.ts';
import { createRunResult } from './execution-result.ts';
import { executeFamilyWork } from './family-execution.ts';
import { disposeFamily, type FamilyExecutionRequest } from './family-run.ts';
import type { ReporterDelivery } from './reporter-dispatcher.ts';
import { reportRunnerErrors } from './runner-error-reporting.ts';
import { markRunStop, type RunResult, type RunnerError } from './run-result.ts';

export type ExecuteRunInput = {
    readonly context: ExecutionReportingContext;
    readonly options: NormalizedExecuteOptions;
    readonly testPlan: TestPlan;
    readonly family: FamilyExecutionRequest | null;
};

type ExecutionReportingContext = {
    readonly dependencies: PreparedExecution['dependencies'];
    readonly reporterDelivery: ReporterDelivery;
};

async function disposeFamilyBeforeDelivery(
    input: ExecuteRunInput
): Promise<readonly RunnerError[]> {
    return await reportRunnerErrors(input.context.reporterDelivery, await disposeFamily(input.family));
}

function describeExecutionErrors(
    errors: readonly RunnerError[],
    executed: Awaited<ReturnType<typeof executeFamilyWork>>['executedTestPlan'],
    family: FamilyExecutionRequest | null
): readonly RunnerError[] {
    if (!executed.stoppedByPolicy && family?.signal.aborted !== true) {
        return errors;
    }
    return errors.map(function markStopped(error) {
        return error.subtype === 'runtime-policy' || error.subtype === 'crash'
            ? markRunStop(error, 'interrupted')
            : error;
    });
}

export async function createRunResultBeforeRunEnd(input: ExecuteRunInput): Promise<RunResult> {
    const { testPlan, options, context: { dependencies, reporterDelivery } } = input;
    const startedAtMicroseconds = Number(dependencies.wallClock.currentMonotonicMicroseconds);
    const startErrors = await reporterDelivery.reportEvent({
        facts: options.runFacts,
        kind: 'run-start',
        root: testPlan.root,
        startedAt: options.startedAt
    });
    const loadRuntimePolicyErrors = await reportRunnerErrors(
        reporterDelivery,
        options.runtimePolicy?.takePendingRunErrors() ?? []
    );
    const { executedTestPlan, processUsage } = await executeFamilyWork(input);
    const finalRuntimePolicyErrors = await reportRunnerErrors(
        reporterDelivery,
        options.runtimePolicy?.takeRunErrors() ?? []
    );
    const finalGlobalErrorObserverErrors = await reportRunnerErrors(
        reporterDelivery,
        dependencies.globalErrorObserver.takeErrors()
    );
    const reporterErrors = [
        ...await disposeFamilyBeforeDelivery(input),
        ...startErrors,
        ...loadRuntimePolicyErrors,
        ...executedTestPlan.reporterErrors,
        ...finalRuntimePolicyErrors,
        ...finalGlobalErrorObserverErrors
    ];

    const result = createRunResult(
        testPlan,
        executedTestPlan.perTest,
        describeExecutionErrors(reporterErrors, executedTestPlan, input.family),
        {
            completedAtMicroseconds: Number(dependencies.wallClock.currentMonotonicMicroseconds),
            leakDiagnostics: leakDiagnosticsForPlan(testPlan, {
                activeResources: { kind: 'observed' },
                promises: dependencies.asyncLeakMonitor.promiseCheck
            }),
            planStatus: 'planned',
            processUsage,
            startedAtMicroseconds,
            testExecutionWallTimeMicroseconds: executedTestPlan.testExecutionWallTimeMicroseconds
        }
    );
    return {
        ...result,
        artifacts: [ ...result.artifacts, ...executedTestPlan.artifacts ]
    };
}
