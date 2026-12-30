import { withAssertionSettlement } from '../test-backbone/assertion-lifetime.ts';
import { withLateAssertionDelivery, type LateAssertionDelivery } from '../test-backbone/late-assertion-delivery.ts';
import { appendRunnerErrors } from './execution-result.ts';
import { createRunResultBeforeRunEnd, type ExecuteRunInput } from './execution-run-result.ts';
import type { ReporterDisposal } from './reporter-dispatcher.ts';
import { withResourceCheckReporting } from './resource-check-reporting.ts';
import { reportRunnerErrors } from './runner-error-reporting.ts';
import type { RunResult, RunnerError } from './run-result.ts';

type ExecuteReportedRunInput = ExecuteRunInput & { readonly reporterDisposal: ReporterDisposal; };

async function finalizeRunWithLateAssertions(
    input: ExecuteReportedRunInput,
    events: LateAssertionDelivery
): Promise<RunResult> {
    const result = await withResourceCheckReporting(
        input.context.reporterDelivery,
        input.options.runtimePolicy,
        input.testPlan,
        async function executeObservedResources() {
            return await createRunResultBeforeRunEnd(input);
        }
    );

    input.context.dependencies.asyncLeakMonitor.stop();

    const diagnostics = await reportRunnerErrors(input.context.reporterDelivery, events.take());
    const finalized = await input.options.finalizeResult(appendRunnerErrors(result, diagnostics));
    return appendRunnerErrors(
        finalized,
        await reportRunnerErrors(input.context.reporterDelivery, events.take())
    );
}

function stopGlobalErrorObservation(input: ExecuteReportedRunInput): readonly RunnerError[] {
    const { globalErrorObserver } = input.context.dependencies;
    const observed = globalErrorObserver.takeErrors();
    globalErrorObserver.stop();
    return observed;
}

async function executeRunWithLateAssertions(
    input: ExecuteReportedRunInput,
    events: LateAssertionDelivery
): Promise<RunResult> {
    const finalizedResult = await finalizeRunWithLateAssertions(input, events);
    const runEndErrors = await input.context.reporterDelivery.reportEvent({
        kind: 'run-end',
        result: finalizedResult
    });
    const lateErrors = await reportRunnerErrors(input.context.reporterDelivery, events.take());
    const resultForFinalReporting = appendRunnerErrors(finalizedResult, [ ...runEndErrors, ...lateErrors ]);
    const finalReporterErrors = await input.context.reporterDelivery.reportResult(resultForFinalReporting);
    const finishDiagnostics = await reportRunnerErrors(input.context.reporterDelivery, events.take());
    const disposeErrors = await input.reporterDisposal.disposeOnce();

    return appendRunnerErrors(resultForFinalReporting, [
        ...finalReporterErrors,
        ...finishDiagnostics,
        ...disposeErrors,
        ...stopGlobalErrorObservation(input),
        ...events.seal()
    ]);
}

export async function executeRun(input: ExecuteReportedRunInput): Promise<RunResult> {
    return await withAssertionSettlement(async function observeSettlements() {
        return await withLateAssertionDelivery(async function deliverLateAssertions(events) {
            return await executeRunWithLateAssertions(input, events);
        });
    });
}
