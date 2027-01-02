import { markRunStop, mergeLeakDiagnostics, unreportedLeakDiagnostics, type RunResult } from '../engine/run-result.ts';
import { finalizedResourceCheckResult } from '../engine/resource-check-result.ts';
import { completeAnalysisResults, reportInterruptedAnalysis } from './supervised-analysis-result.ts';
import {
    omitStreamedErrors,
    resultWithRetainedArtifacts,
    reportResultWithDelivery,
    reportTerminalCases
} from './run-result-reporting.ts';
import { createRunResultFromCollectedPlan, emptyRunPlanStatus } from './collected-run-plan.ts';
import type { CollectedRunPlan, ResolvedRun } from './run-types.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';
import { isSupervisedAnalysis, type SupervisedChildProcess } from './supervised-child-process.ts';
import { captureCrashEvidence } from './supervised-run-process-policy.ts';
import {
    deduplicatedChildRuntimePolicyErrors,
    deduplicatedRuntimePolicyErrors,
    measureCaseExecutionWindow,
    type StoredRunValue,
    type SupervisedRunState
} from './supervised-run-state.ts';

type SupervisedRunCompletion = {
    readonly child: Pick<SupervisedChildProcess, 'exitCode' | 'signalCode'>;
    readonly collectedPlan: StoredRunValue<CollectedRunPlan | null>;
    readonly completedResult: StoredRunValue<RunResult | null>;
    readonly dependencies: Pick<RunOrchestratorDependencies, 'wallClock'>;
    readonly finalizeResult: (result: RunResult) => Promise<RunResult>;
    readonly reporterDelivery: Awaited<ReturnType<RunOrchestratorDependencies['reporterDispatcher']['createDelivery']>>;
    readonly reporterEvents: { readonly wait: () => Promise<void>; };
    readonly resolvedRun: ResolvedRun;
    readonly state: SupervisedRunState;
    readonly terminalFailure: StoredRunValue<boolean>;
    readonly timeout: { readonly clear: () => void; };
};

type ReadSupervisedPlan = (run: ResolvedRun) => CollectedRunPlan;

type PartialRunResultInput = {
    readonly collectedPlan: CollectedRunPlan;
    readonly dependencies: SupervisedRunCompletion['dependencies'];
    readonly resolvedRun: ResolvedRun;
    readonly startedAtMicroseconds: number;
    readonly state: SupervisedRunState;
};

function partialRunPlanStatus(input: PartialRunResultInput): RunResult['planStatus'] {
    const { resolvedRun, collectedPlan } = input;
    if (resolvedRun.facts.cases.length > 0) {
        return 'planned';
    }
    if (!resolvedRun.request.lastFailed && resolvedRun.request.shard.total === 1) {
        return 'planned';
    }
    return emptyRunPlanStatus(resolvedRun, collectedPlan);
}

function createPartialRunResult(input: PartialRunResultInput): RunResult {
    const perTest = isSupervisedAnalysis(input.resolvedRun)
        ? completeAnalysisResults(input.collectedPlan, input.state.perTestResults())
        : input.state.perTestResults();
    return createRunResultFromCollectedPlan(
        input.collectedPlan,
        perTest,
        input.state.runnerErrors(),
        {
            completedAtMicroseconds: Number(input.dependencies.wallClock.currentMonotonicMicroseconds),
            leakDiagnostics: mergeLeakDiagnostics([ { leakDiagnostics: unreportedLeakDiagnostics, perTest } ]),
            planStatus: partialRunPlanStatus(input),
            processUsage: null,
            startedAtMicroseconds: input.startedAtMicroseconds,
            testExecutionWallTimeMicroseconds: measureCaseExecutionWindow([ input.state ])
        }
    );
}

function resultWithSupervisedArtifacts(result: RunResult, runtime: SupervisedRunCompletion): RunResult {
    return resultWithRetainedArtifacts(
        finalizedResourceCheckResult(result, runtime.state.resourceChecks()),
        runtime.state.artifacts(),
        runtime.resolvedRun.facts.execution.retries?.artifacts ?? 'first-failure-and-final'
    );
}

function parentTimedResult(
    runtime: SupervisedRunCompletion,
    startedAtMicroseconds: number,
    readSupervisedPlan: ReadSupervisedPlan
): RunResult {
    const collectedPlan = runtime.collectedPlan.read() ?? readSupervisedPlan(runtime.resolvedRun);

    return resultWithSupervisedArtifacts(
        createPartialRunResult({
            collectedPlan,
            dependencies: runtime.dependencies,
            resolvedRun: runtime.resolvedRun,
            startedAtMicroseconds,
            state: runtime.state
        }),
        runtime
    );
}

function selectRunResult(
    runtime: SupervisedRunCompletion,
    startedAtMicroseconds: number,
    readSupervisedPlan: ReadSupervisedPlan
): RunResult {
    const completedResult = runtime.completedResult.read();
    const parentResult = parentTimedResult(runtime, startedAtMicroseconds, readSupervisedPlan);

    if (completedResult === null) {
        return parentResult;
    }

    const supervisorErrors = runtime.state.runnerErrors();
    const childErrors = omitStreamedErrors(completedResult.runnerErrors, supervisorErrors);
    const runnerErrors = deduplicatedRuntimePolicyErrors([
        ...supervisorErrors,
        ...deduplicatedChildRuntimePolicyErrors(childErrors, supervisorErrors)
    ]);

    return {
        ...parentResult,
        resourceVersions: completedResult.resourceVersions,
        leakDiagnostics: completedResult.leakDiagnostics,
        processUsage: completedResult.processUsage,
        runnerErrors,
        status: runnerErrors.length === 0 ? parentResult.status : 'failed'
    };
}

async function reportFinalResult(result: RunResult, runtime: SupervisedRunCompletion): Promise<RunResult> {
    return await reportResultWithDelivery(result, runtime.reporterDelivery);
}

function retainChildExitEvidence(runtime: SupervisedRunCompletion): void {
    if (
        runtime.state.artifacts().every(function capturedCrash(artifact) {
            return !(artifact.payload.kind === 'worker-crash' && artifact.source === 'boundary-captured');
        })
    ) {
        return;
    }
    runtime.state.recordBoundaryFailure({
        kind: 'worker-crash',
        reason: 'process-exit',
        exitCode: runtime.child.exitCode,
        signal: runtime.child.signalCode,
        coreDumpPath: null,
        nativeAddons: null
    });
}

function recordUnexpectedChildExit(runtime: SupervisedRunCompletion): void {
    if (runtime.child.exitCode === null && runtime.child.signalCode === null) {
        return;
    }
    if (runtime.completedResult.read() === null && !runtime.terminalFailure.read()) {
        runtime.terminalFailure.write(true);
        runtime.state.recordRunnerError(
            markRunStop(
                captureCrashEvidence(runtime.state, 'Supervised child exited before returning a result.'),
                'interrupted'
            )
        );
        runtime.state.recordTerminalActiveCases(
            'crashed',
            Number(runtime.dependencies.wallClock.currentMonotonicMicroseconds)
        );
    }
}

export function createSupervisedRunFinalizer(readSupervisedPlan: ReadSupervisedPlan) {
    return async function finishSupervisedRuntime(
        runtime: SupervisedRunCompletion,
        startedAtMicroseconds: number
    ): Promise<RunResult> {
        runtime.timeout.clear();
        recordUnexpectedChildExit(runtime);
        retainChildExitEvidence(runtime);
        await runtime.reporterEvents.wait();

        const result = await runtime.finalizeResult(
            selectRunResult(runtime, startedAtMicroseconds, readSupervisedPlan)
        );

        const plan = runtime.collectedPlan.read() ?? readSupervisedPlan(runtime.resolvedRun);
        const interrupted = isSupervisedAnalysis(runtime.resolvedRun) && runtime.completedResult.read() === null;
        const reportedResult = interrupted
            ? await reportInterruptedAnalysis(result, plan, runtime.state, runtime.reporterDelivery)
            : await reportTerminalCases(result, runtime.state.terminalCases(), plan, runtime.reporterDelivery);
        return await reportFinalResult(reportedResult, runtime);
    };
}
