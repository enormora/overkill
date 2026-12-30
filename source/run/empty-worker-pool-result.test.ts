import { suite, test } from '@overkill-dev/test';

import { defaultRunRequest } from '../test-support/run-command-factory.ts';
import {
    createCollectedPlan,
    fakeDependencies,
    workerPoolResolvedRun
} from '../test-support/worker-pool-execution-state.ts';
import { createEmptyWorkerPoolResult } from './empty-worker-pool-result.ts';
import { createSupervisedRunState } from './supervised-run-state.ts';
import type { WorkerPoolRunRuntime } from './worker-pool-runtime.ts';

type CollectedRunPlan = WorkerPoolRunRuntime['collectedPlan'];
type ResolvedRun = WorkerPoolRunRuntime['resolvedRun'];
type ReportedEvent = Parameters<WorkerPoolRunRuntime['reporterDelivery']['reportEvent']>[0];
type ReporterEventRecorder = {
    readonly record: (event: ReportedEvent) => void;
};

const integrationPath = 'source/integration-tests/runtime/fixtures/passing.test.ts';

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

export const testNode = suite('Worker pool empty results', [
    test('retains the planned count when no workers execute cases', async function (scope) {
        const result = await createEmptyWorkerPoolResult(
            workerPoolResolvedRun(createCollectedPlan()),
            fakeDependencies(),
            createSupervisedRunState('first-failure-and-final'),
            async function (unreportedResult) {
                return unreportedResult;
            }
        );

        scope.assert.equal(result.summary.planned, 1);
        return scope.assert.collect();
    }),
    test('reports an empty shard with run start and run end events', async function (scope) {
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

        const reported = {
            status: result.planStatus,
            planned: result.summary.planned,
            events: events.map(function toKind(event) {
                return event.kind;
            })
        };
        scope.assert.deepEqual(reported, { status: 'empty-shard', planned: 0, events: [ 'run-start', 'run-end' ] });
        return scope.assert.collect();
    })
]);
