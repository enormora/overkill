import { suite, test } from '@overkill-dev/test';

import { leaksNotChecked } from '../engine/run-result.ts';
import { summaryRunTimings } from '../engine/run-timings.ts';
import { defaultRunRequest } from '../test-support/run-command-factory.ts';
import {
    createCollectedPlan,
    createCollectedPlanWithMissingResult,
    createTaskRun,
    fakeDependencies,
    fakeWorkerRuntime,
    workerPoolResolvedRun
} from '../test-support/worker-pool-execution-state.ts';
import type { PerTestResult, RunResult } from '../packages/engine/engine.entry-point.ts';
import { createStoredRunValue, createSupervisedRunState, type SupervisedRunState } from './supervised-run-state.ts';
import { createEmptyWorkerPoolResult, finishWorkerPoolRun } from './worker-pool-results.ts';
import type { PlacementTrace } from './placement-trace.ts';
import type { WorkerPoolRunRuntime } from './worker-pool-runtime.ts';

type CollectedRunPlan = WorkerPoolRunRuntime['collectedPlan'];
type ResolvedRun = WorkerPoolRunRuntime['resolvedRun'];
type ReportedEvent = Parameters<WorkerPoolRunRuntime['reporterDelivery']['reportEvent']>[0];
type ReporterEventRecorder = {
    readonly record: (event: ReportedEvent) => void;
};
type TraceCapturingRuntime = {
    readonly placementTraces: readonly PlacementTrace[];
    readonly runtime: WorkerPoolRunRuntime;
};

const integrationPath = 'source/integration-tests/runtime/fixtures/passing.test.ts';
const testCaseMetadata = {
    annotations: {},
    controls: {},
    definitionLocations: [ { kind: 'unknown' as const } ]
} as const;

function firstCaseId(): PerTestResult['id'] {
    return {
        file: integrationPath,
        params: null,
        suite: [ 'integration' ],
        title: 'first'
    };
}

function emptyShardResolvedRun(collectedPlan: CollectedRunPlan): ResolvedRun {
    const resolvedRun = workerPoolResolvedRun({ ...collectedPlan, files: [] });
    const { placementPlan } = resolvedRun.facts.execution;

    if (placementPlan === null) {
        throw new Error('Worker-pool fixture requires a placement plan.');
    }

    return {
        ...resolvedRun,
        facts: {
            ...resolvedRun.facts,
            execution: {
                ...resolvedRun.facts.execution,
                placementPlan: {
                    ...placementPlan,
                    assignments: [],
                    units: []
                }
            },
            reproducibility: {
                ...resolvedRun.facts.reproducibility,
                shard: { index: 2, total: 2 }
            }
        },
        request: defaultRunRequest({
            paths: [ integrationPath ],
            profile: 'integration',
            shard: { index: 2, total: 2 }
        })
    };
}

function emptyRunResult(perTest: readonly PerTestResult[]): RunResult {
    return {
        preparationFacts: null,
        baselineReports: [],
        resourceChecks: [],
        artifacts: [],
        bySuite: {},
        leakDiagnostics: { activeResources: { kind: 'observed' }, promises: { kind: 'observed' } },
        orphans: [],
        perTest,
        planStatus: 'planned',
        processUsage: null,
        runnerErrors: [],
        status: 'passed',
        summary: {
            crashed: 0,
            defined: 0,
            discovered: 0,
            failed: 0,
            inconclusive: 0,
            passed: perTest.length,
            planned: perTest.length,
            processExhausted: 0,
            runtimePolicy: 0,
            skipped: 0
        },
        timings: summaryRunTimings({
            testExecutionWallTimeMicroseconds: 0,
            totalWallTimeMicroseconds: 0
        })
    };
}

function passResult(): PerTestResult {
    const id = firstCaseId();

    return {
        property: null,
        benchmark: null,
        attempts: [ {
            property: null,
            benchmark: null,
            attempt: { index: 0 },
            durationMicroseconds: 0,
            outcome: { kind: 'pass' },
            verdict: 'pass'
        } ],
        retried: null,
        definitionLocations: [ { kind: 'unknown' as const } ],
        id,
        outcome: { kind: 'pass' },
        verdict: 'pass',
        durationMicroseconds: 0,
        workId: { familyVariant: null, case: id, runtimes: [], workload: null }
    };
}

function createRecordingDependencies(recorder: ReporterEventRecorder): WorkerPoolRunRuntime['dependencies'] {
    return {
        ...fakeDependencies(),
        reporterDispatcher: {
            async createDelivery() {
                return {
                    async disposeReporters() {
                        return [];
                    },
                    async reportEvent(event) {
                        recorder.record(event);

                        return [];
                    },
                    async reportResult() {
                        return [];
                    }
                };
            },
            async trackRunnerErrorDelivery(work) {
                return { deliveredRunnerErrors: [], result: await work(), undeliveredRunnerErrors: [] };
            }
        }
    };
}

function measuredResultRuntime(): WorkerPoolRunRuntime {
    return {
        ...fakeWorkerRuntime(createCollectedPlanWithMissingResult()),
        poolProcessUsageTracker: {
            finish() {
                return {
                    activeResourceTypes: [],
                    end: {
                        activeResourceCount: 0,
                        activeResourceTypes: [],
                        capturedAtMicroseconds: 1,
                        javaScriptEngineHeapBytes: 2,
                        residentSetBytes: 3
                    },
                    peakActiveResourceCount: 0,
                    peakJavaScriptEngineHeapBytes: 2,
                    peakResidentSetBytes: 3,
                    peakResidentSetGrowthBytesPerSecond: 0,
                    sampleCount: 1,
                    start: {
                        activeResourceCount: 0,
                        activeResourceTypes: [],
                        capturedAtMicroseconds: 0,
                        javaScriptEngineHeapBytes: 1,
                        residentSetBytes: 2
                    }
                };
            },
            start() {
                return undefined;
            }
        },
        previousPoolSample: createStoredRunValue<ReturnType<WorkerPoolRunRuntime['previousPoolSample']['read']>>(null)
    };
}

function traceCapturingRuntime(): TraceCapturingRuntime {
    const placementTraces: PlacementTrace[] = [];

    return {
        placementTraces,
        runtime: {
            ...measuredResultRuntime(),
            async finalizeResult(completion) {
                placementTraces.push(completion.placementTrace);

                return completion.result;
            }
        }
    };
}

function recordFinalizationArtifacts(
    runtime: WorkerPoolRunRuntime,
    activeState: SupervisedRunState,
    completedState: SupervisedRunState
): void {
    runtime.runState.recordCapturedOutput('stdout', Buffer.from('run artifact'), 1);
    activeState.recordCapturedOutput('stdout', Buffer.from('active artifact'), 3);
    completedState.recordCapturedOutput('stderr', Buffer.from('completed artifact'), 2);
}

function prepareFinalizationRuntime(
    runtime: WorkerPoolRunRuntime,
    activeState: SupervisedRunState,
    completedState: SupervisedRunState
): void {
    recordFinalizationArtifacts(runtime, activeState, completedState);
    runtime.activeTasks.add(createTaskRun(activeState));
    runtime.taskResults.push(emptyRunResult([ passResult() ]));
}

async function workerPoolFinalizationResults(): Promise<{
    readonly emptyResult: RunResult;
    readonly placementTrace: PlacementTrace;
    readonly result: RunResult;
}> {
    const { placementTraces, runtime } = traceCapturingRuntime();
    const activeState = createSupervisedRunState('first-failure-and-final');
    const completedState = createSupervisedRunState('first-failure-and-final');

    prepareFinalizationRuntime(runtime, activeState, completedState);

    const result = await finishWorkerPoolRun(runtime, [ createTaskRun(completedState) ], 10);
    const emptyResult = await createEmptyWorkerPoolResult(
        workerPoolResolvedRun(createCollectedPlan()),
        runtime.dependencies,
        createSupervisedRunState('first-failure-and-final'),
        async function (unreportedResult) {
            return unreportedResult;
        }
    );

    const placementTrace = placementTraces[0];

    if (placementTrace === undefined) {
        throw new Error('Worker-pool finalization did not provide a placement trace.');
    }

    return { emptyResult, placementTrace, result };
}

function completedCaseAt(started: number, ended: number): SupervisedRunState {
    const state = createSupervisedRunState('first-failure-and-final');
    const result = passResult();
    state.addActiveCase('first', { capture: null, id: result.id, workId: result.workId }, started, { index: 0 });
    state.recordPerTestResult('first', result, ended);
    return state;
}

export const testNode = suite({
    ...testCaseMetadata,
    title: 'Worker pool results',
    children: [
        test({
            ...testCaseMetadata,
            title: 'worker-pool finalization and empty results aggregate run state',
            async body(scope) {
                const { emptyResult, placementTrace, result } = await workerPoolFinalizationResults();

                scope.assert.equal(result.perTest[0]?.id.title, 'first');
                scope.assert.deepEqual(placementTrace.entries, []);
                scope.assert.equal(Object.isFrozen(placementTrace), true);
                scope.assert.deepEqual(
                    result.artifacts.map(function toText(artifact) {
                        if (artifact.payload.kind !== 'captured-output') {
                            throw new Error('Expected captured output artifact.');
                        }

                        return artifact.payload.text;
                    }),
                    [ 'run artifact', 'completed artifact', 'active artifact' ]
                );
                scope.assert.equal(emptyResult.summary.planned, 1);

                return scope.assert.collect();
            }
        }),
        test('takes the leak checks from the workers that ran the tests', async function (scope) {
            const runtime = fakeWorkerRuntime(createCollectedPlan());
            const leakDiagnostics = leaksNotChecked('test worker reason');
            runtime.taskResults.push({ ...emptyRunResult([ passResult() ]), leakDiagnostics });
            const result = await finishWorkerPoolRun(runtime, [], 0);

            scope.assert.deepEqual(result.leakDiagnostics, leakDiagnostics);
            return scope.assert.collect();
        }),
        test('reports leaks as not checked when a worker ended before its result', async function (scope) {
            const runtime = fakeWorkerRuntime(createCollectedPlanWithMissingResult());
            const ended = Number(runtime.dependencies.wallClock.currentMonotonicMicroseconds);
            const result = await finishWorkerPoolRun(
                runtime,
                [ createTaskRun(completedCaseAt(ended - 10, ended)) ],
                ended - 10
            );

            scope.assert.deepEqual(
                result.leakDiagnostics,
                leaksNotChecked('The process that ran the tests ended before it reported its leak checks.')
            );
            return scope.assert.collect();
        }),
        test('reports the execution window across separate worker tasks', async function (scope) {
            const runtime = fakeWorkerRuntime(createCollectedPlanWithMissingResult());
            const ended = Number(runtime.dependencies.wallClock.currentMonotonicMicroseconds);
            const early = createTaskRun(completedCaseAt(ended - 90, ended - 75));
            const late = createTaskRun(completedCaseAt(ended - 25, ended - 10));
            const result = await finishWorkerPoolRun(runtime, [ early, late ], ended - 100);

            scope.assert.equal(result.timings.summary.testExecutionWallTimeMicroseconds, 80);
            return scope.assert.collect();
        }),
        test({
            ...testCaseMetadata,
            title: 'worker-pool empty shard results report a successful empty shard run',
            async body(scope) {
                const events: ReportedEvent[] = [];
                const result = await createEmptyWorkerPoolResult(
                    emptyShardResolvedRun(createCollectedPlan()),
                    createRecordingDependencies({
                        record(event) {
                            events.push(event);
                        }
                    }),
                    createSupervisedRunState('first-failure-and-final'),
                    async function (unreportedResult) {
                        return unreportedResult;
                    }
                );

                scope.assert.equal(result.planStatus, 'empty-shard');
                scope.assert.equal(result.summary.planned, 0);
                scope.assert.deepEqual(
                    events.map(function toKind(event) {
                        return event.kind;
                    }),
                    [ 'run-start', 'run-end' ]
                );

                return scope.assert.collect();
            }
        })
    ]
});
