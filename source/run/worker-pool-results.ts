import {
    retainUniqueLateAssertionDiagnostics,
    lateAssertionDiagnosticId
} from '../test-backbone/assertion-lifetime.ts';
import { finalizedResourceCheckResult } from '../engine/resource-check-result.ts';
import { mergeLeakDiagnostics, noTestLeakDiagnostics, unreportedLeakDiagnostics } from '../engine/run-result.ts';
import { workIdentityKey } from '../test-backbone/identity.ts';
import { currentResourceCheckBroker } from './resource-check-broker.ts';
import type {
    PerTestResult,
    RunArtifact,
    RunProcessUsage,
    RunResult,
    RunnerError
} from './run-engine-primitives.ts';
import { resultWithRetainedArtifacts, reportResultWithDelivery, reportTerminalCases } from './run-result-reporting.ts';
import {
    collectedRunCaseEntries,
    createRunResultFromCollectedPlan
} from './collected-run-plan.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';
import { resultWithResolvedTimingCollection } from './run-timing-collection.ts';
import type { CollectedRunPlan } from './run-types.ts';
import { createReporterDelivery } from './supervised-run-runtime.ts';
import { measureCaseExecutionWindow, type SupervisedRunState } from './supervised-run-state.ts';
import {
    workerPoolCollectedPlan,
    workerPoolPlacementTrace,
    type WorkerPoolRunRuntime,
    type WorkerPoolTaskRun
    // eslint-disable-next-line import/max-dependencies -- This orchestration boundary consumes the resource-check protocol directly.
} from './worker-pool-runtime.ts';

function taskArtifacts(runtime: WorkerPoolRunRuntime): readonly RunArtifact[] {
    return Array.from(runtime.activeTasks).flatMap(function toArtifacts(taskRun) {
        return taskRun.state.artifacts();
    });
}

function allTaskArtifacts(completedTaskRuns: readonly WorkerPoolTaskRun[]): readonly RunArtifact[] {
    return completedTaskRuns
        .filter(function includesArtifacts(taskRun) {
            return taskRun.includeArtifacts.read();
        })
        .flatMap(function toArtifacts(taskRun) {
            return taskRun.state.artifacts();
        });
}

function allTaskErrors(
    runtime: WorkerPoolRunRuntime,
    completedTaskRuns: readonly WorkerPoolTaskRun[]
): readonly RunnerError[] {
    return retainUniqueLateAssertionDiagnostics([
        ...runtime.collectionRunnerErrors,
        ...runtime.runState.runnerErrors(),
        ...completedTaskRuns.flatMap(function toErrors(taskRun) {
            return taskRun.state.runnerErrors();
        }),
        ...runtime.taskResults.flatMap(function toErrors(result) {
            return result.runnerErrors;
        })
    ]);
}

function orderedPerTest(
    collectedPlan: CollectedRunPlan,
    perTest: readonly PerTestResult[]
): readonly PerTestResult[] {
    const results = new Map(perTest.map(function toEntry(result) {
        return [ workIdentityKey(result.workId), result ];
    }));

    return collectedRunCaseEntries(collectedPlan).flatMap(function toResult(entry) {
        const result = results.get(workIdentityKey(entry.workId));

        return result === undefined ? [] : [ result ];
    });
}

function poolLeakDiagnostics(
    runtime: WorkerPoolRunRuntime,
    perTest: readonly PerTestResult[]
): RunResult['leakDiagnostics'] {
    const reportedRuns = runtime.taskResults.flatMap(function readRun({ leakDiagnostics, perTest: reported }) {
        return [ { leakDiagnostics, perTest: reported } ];
    });
    const reportedWork = new Set(reportedRuns.flatMap(function readWork(result) {
        return result.perTest.map(function readKey(test) {
            return workIdentityKey(test.workId);
        });
    }));
    const unreportedTests = perTest.filter(function isUnreported(test) {
        return !reportedWork.has(workIdentityKey(test.workId));
    });
    return mergeLeakDiagnostics([
        ...reportedRuns,
        { leakDiagnostics: unreportedLeakDiagnostics, perTest: unreportedTests }
    ]);
}

function resultWithArtifacts(result: RunResult, artifacts: readonly RunArtifact[]): RunResult {
    if (artifacts.length === 0) {
        return result;
    }

    return resultWithRetainedArtifacts(result, artifacts, 'all');
}

function finishPoolProcessUsage(runtime: WorkerPoolRunRuntime): RunProcessUsage | null {
    return runtime.poolProcessUsageTracker?.finish() ?? null;
}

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

async function reportFinalResult(
    result: RunResult,
    runtime: WorkerPoolRunRuntime,
    completedTaskRuns: readonly WorkerPoolTaskRun[]
): Promise<RunResult> {
    const terminalCases = [ ...completedTaskRuns, ...runtime.activeTasks ]
        .filter(function retainedTask(task) {
            return task.includeArtifacts.read();
        })
        .flatMap(function pendingTerminalCases(task) {
            return task.state.terminalCases();
        });
    const terminalResult = await reportTerminalCases(
        result,
        terminalCases,
        runtime.collectedPlan,
        runtime.reporterDelivery
    );

    return await reportResultWithDelivery(
        resultWithRetainedArtifacts(
            terminalResult,
            [],
            runtime
                .resolvedRun
                .facts
                .execution
                .retries
                ?.artifacts ?? 'first-failure-and-final'
        ),
        runtime.reporterDelivery
    );
}

async function retainHostErrors(runtime: WorkerPoolRunRuntime): Promise<void> {
    const hostErrors = runtime.pool.takeHostRunnerErrors?.() ?? [];
    runtime.runState.recordRunnerErrors(hostErrors);
    for (const error of hostErrors) {
        if (lateAssertionDiagnosticId(error) !== null) {
            runtime.runState.recordRunnerErrors(
                await runtime.reporterDelivery.reportEvent({ kind: 'runner-error', error })
            );
        }
    }
}

export async function finishWorkerPoolRun(
    runtime: WorkerPoolRunRuntime,
    completedTaskRuns: readonly WorkerPoolTaskRun[],
    startedAtMicroseconds: number
): Promise<RunResult> {
    await runtime.reporterEvents.wait();
    await retainHostErrors(runtime);
    const perTest = orderedPerTest(
        runtime.collectedPlan,
        [
            ...completedTaskRuns
                .filter(function includesPerTest(taskRun) {
                    return taskRun.includeArtifacts.read();
                })
                .flatMap(function toPerTest(taskRun) {
                    return taskRun.state.perTestResults();
                }),
            ...runtime.taskResults.flatMap(function toPerTest(result) {
                return result.perTest;
            })
        ]
    );
    const caseStates = [
        runtime.runState,
        ...completedTaskRuns.map(function (task) {
            return task.state;
        })
    ];
    const result = resultWithArtifacts(
        createRunResultFromCollectedPlan(
            runtime.collectedPlan,
            perTest,
            allTaskErrors(runtime, completedTaskRuns),
            {
                completedAtMicroseconds: Number(runtime.dependencies.wallClock.currentMonotonicMicroseconds),
                leakDiagnostics: poolLeakDiagnostics(runtime, perTest),
                planStatus: 'planned',
                processUsage: finishPoolProcessUsage(runtime),
                startedAtMicroseconds,
                testExecutionWallTimeMicroseconds: measureCaseExecutionWindow(caseStates)
            }
        ),
        [
            ...runtime.runState.artifacts(),
            ...allTaskArtifacts(completedTaskRuns),
            ...taskArtifacts(runtime),
            ...runtime.taskResults.flatMap(function boundaryEvidence(taskResult) {
                return taskResult.artifacts.filter(function runBoundary(artifact) {
                    return artifact.id.scope.kind === 'run' &&
                        (artifact.payload.kind === 'worker-crash' || artifact.payload.kind === 'process-exhaustion');
                });
            })
        ]
    );

    const resourceChecks = currentResourceCheckBroker()?.snapshots() ?? [];
    return await reportFinalResult(
        await runtime.finalizeResult({
            placementTrace: workerPoolPlacementTrace(runtime).finish(),
            result: finalizedResourceCheckResult(result, resourceChecks)
        }),
        runtime,
        completedTaskRuns
    );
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
    const result = resultWithArtifacts(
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
