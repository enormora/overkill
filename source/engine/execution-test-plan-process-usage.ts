import type { TestPlan } from '../test-backbone/test-plan.ts';
import { familyRunnerError } from './family-completion.ts';
import type { NormalizedExecuteOptions } from './execution-options.ts';
import {
    executeCasesAndMeasureProcessUsage,
    type ProcessUsageCaseResult
} from './execution-process-tracked-cases.ts';
import { createExecutionSupervision } from './execution-supervision.ts';
import { executeConcurrentTestPlanCases } from './execution-concurrent-test-plan-cases.ts';
import { executeSerialTestPlanCases } from './execution-serial-test-plan-cases.ts';
import type { ExecutedTestPlan, ExecuteTestPlanCasesInput } from './execution-case-batch.ts';
import type { ReporterDelivery } from './reporter-dispatcher.ts';
import type { ExecutionCaseDependencies } from './case-attempt-context.ts';

type RuntimeExecutionContext = {
    readonly dependencies: ExecutionCaseDependencies;
    readonly reporterDelivery: ReporterDelivery;
    readonly signal: Readonly<AbortSignal> | null;
};

async function executeTestPlanCasesWithMode(
    input: ExecuteTestPlanCasesInput
): Promise<ExecutedTestPlan> {
    if (input.options.execution.mode === 'concurrent-in-process') {
        return await executeConcurrentTestPlanCases(input, input.options.execution);
    }

    return await executeSerialTestPlanCases(input);
}

export async function executeTestPlanCasesAndMeasureProcessUsage(
    testPlan: TestPlan,
    options: NormalizedExecuteOptions,
    context: RuntimeExecutionContext
): Promise<ProcessUsageCaseResult<ExecutedTestPlan>> {
    const { dependencies, reporterDelivery, signal } = context;
    const supervision = createExecutionSupervision();
    const input: ExecuteTestPlanCasesInput = {
        context: { dependencies, reporterDelivery },
        options,
        supervision,
        testPlan
    };

    function cancel(): void {
        supervision.cancel();
        supervision.recordRunnerError(familyRunnerError(signal?.reason));
    }
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted === true) {
        cancel();
    }
    try {
        return await executeCasesAndMeasureProcessUsage(input, executeTestPlanCasesWithMode);
    } finally {
        signal?.removeEventListener('abort', cancel);
    }
}
