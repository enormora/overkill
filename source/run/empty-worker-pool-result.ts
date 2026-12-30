import { noTestLeakDiagnostics } from '../engine/run-result.ts';
import { createRunResultFromCollectedPlan } from './collected-run-plan.ts';
import type { RunResult, RunnerError } from './run-engine-primitives.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';
import { appendRunArtifacts, reportResultWithDelivery } from './run-result-reporting.ts';
import { resultWithResolvedTimingCollection } from './run-timing-collection.ts';
import type { CollectedRunPlan } from './run-types.ts';
import { createReporterDelivery } from './supervised-run-runtime.ts';
import { measureCaseExecutionWindow, type SupervisedRunState } from './supervised-run-state.ts';
import { workerPoolCollectedPlan, type WorkerPoolRunRuntime } from './worker-pool-runtime.ts';

function emptyWorkerPoolPlanStatus(resolvedRun: WorkerPoolRunRuntime['resolvedRun']): RunResult['planStatus'] {
    return resolvedRun.facts.cases.length === 0 && resolvedRun.request.shard.total > 1
        ? 'empty-shard'
        : 'empty-selection';
}

function runStartTimeFromMilliseconds(milliseconds: number): string {
    const startedAt = new Date(milliseconds);

    return startedAt.toISOString();
}

async function reportEmptyShardRunStart(
    reporterDelivery: Awaited<ReturnType<typeof createReporterDelivery>>,
    resolvedRun: WorkerPoolRunRuntime['resolvedRun'],
    collectedPlan: CollectedRunPlan,
    startedAtMilliseconds: number
): Promise<readonly RunnerError[]> {
    if (emptyWorkerPoolPlanStatus(resolvedRun) !== 'empty-shard') {
        return [];
    }

    return await reporterDelivery.reportEvent({
        facts: resolvedRun.facts,
        kind: 'run-start',
        root: {
            annotations: collectedPlan.root.annotations,
            title: collectedPlan.root.title
        },
        startedAt: runStartTimeFromMilliseconds(startedAtMilliseconds)
    });
}

export async function createEmptyWorkerPoolResult(
    resolvedRun: WorkerPoolRunRuntime['resolvedRun'],
    dependencies: RunOrchestratorDependencies,
    collectionRunState: SupervisedRunState,
    finalizeResult: (result: RunResult) => Promise<RunResult>
): Promise<RunResult> {
    const reporterDelivery = await createReporterDelivery(resolvedRun, dependencies);
    const startedAtMilliseconds = dependencies.wallClock.currentUnixEpochMilliseconds;
    const startedAtMicroseconds = Number(dependencies.wallClock.currentMonotonicMicroseconds);
    const collectedPlan = workerPoolCollectedPlan(resolvedRun);
    const runStartErrors = await reportEmptyShardRunStart(
        reporterDelivery,
        resolvedRun,
        collectedPlan,
        startedAtMilliseconds
    );
    const result = appendRunArtifacts(
        createRunResultFromCollectedPlan(
            collectedPlan,
            [],
            [ ...resolvedRun.collectionRunnerErrors, ...collectionRunState.runnerErrors(), ...runStartErrors ],
            {
                completedAtMicroseconds: Number(dependencies.wallClock.currentMonotonicMicroseconds),
                leakDiagnostics: noTestLeakDiagnostics,
                planStatus: emptyWorkerPoolPlanStatus(resolvedRun),
                processUsage: null,
                startedAtMicroseconds,
                testExecutionWallTimeMicroseconds: measureCaseExecutionWindow([ collectionRunState ])
            }
        ),
        collectionRunState.artifacts()
    );
    return await reportResultWithDelivery(
        await finalizeResult(resultWithResolvedTimingCollection(resolvedRun, result)),
        reporterDelivery
    );
}
