import { type TestScope, suite, test } from '@overkill-dev/test';

import { createCollectedPlan, fakeWorkerRuntime } from '../test-support/worker-pool-execution-state.ts';
import type { PlacementPlan, WorkUnit } from './run-types.ts';
import {
    createBatchRunCommand,
    createRunCommand,
    firstPlanUnit,
    placementRunWork,
    type WorkerPoolBatchCommand
} from './worker-pool-command.ts';
import type { WorkerPoolLeaseMember } from './worker-pool-dispatch-state.ts';
import type { WorkerPoolRunRuntime } from './worker-pool-runtime.ts';

const testCaseMetadata = {
    annotations: {},
    controls: {},
    definitionLocations: [ { kind: 'unknown' as const } ]
} as const;

function placementPlan(runtime: WorkerPoolRunRuntime): PlacementPlan {
    const plan = runtime.resolvedRun.facts.execution.placementPlan;

    if (plan === null) {
        throw new Error('Worker-pool runtime fixture requires a placement plan.');
    }

    return plan;
}

function firstUnit(runtime: WorkerPoolRunRuntime): WorkUnit {
    return firstPlanUnit(placementPlan(runtime));
}

function childHostRuntime(runtime: WorkerPoolRunRuntime): WorkerPoolRunRuntime {
    const { execution } = runtime.resolvedRun.facts;

    if (execution.processModel !== 'worker-pool') {
        throw new Error('Worker-pool command fixture requires worker-pool execution facts.');
    }

    return {
        ...runtime,
        resolvedRun: {
            ...runtime.resolvedRun,
            facts: {
                ...runtime.resolvedRun.facts,
                execution: {
                    ...execution,
                    hostProcess: {
                        kind: 'child',
                        nodeArguments: [ '--conditions=fixture' ],
                        reasons: [ 'node-arguments' ]
                    }
                }
            }
        }
    };
}

function unitWithoutFile(runtime: WorkerPoolRunRuntime): WorkUnit {
    const unit = firstUnit(runtime);
    const work = unit.work[0];

    return {
        ...unit,
        work: [
            {
                ...work,
                case: {
                    ...work.case,
                    file: null
                }
            }
        ]
    };
}

function leaseMember(unit: WorkUnit): WorkerPoolLeaseMember {
    return {
        attempt: 'attempt-1',
        traceUnit: {
            familyVariant: null,
            key: unit.id.key,
            mode: unit.id.mode,
            runtimes: unit.id.runtimes,
            workload: unit.id.workload
        },
        unit
    };
}

const delayedTestFile = 'source/integration-tests/runtime/fixtures/delayed-pass.test.ts';

function freshBatchWithResourceScope(resourceScope: 'per-case' | 'per-suite'): WorkerPoolBatchCommand {
    const collectedPlan = createCollectedPlan();
    const file = collectedPlan.files[0];
    const testCase = file?.cases[0];
    if (file === undefined || testCase === undefined) {
        throw new Error('Collected plan fixture requires a file-backed case.');
    }
    const runtime = fakeWorkerRuntime({
        ...collectedPlan,
        files: [ file, {
            ...file,
            file: delayedTestFile,
            cases: [ {
                ...testCase,
                resourceAttachments: {
                    ...testCase.resourceAttachments,
                    directResources: [ { key: 'fixture', resourceName: 'fixture' } ],
                    resourceGraph: [ {
                        dependencies: [],
                        handleTransport: 'local',
                        name: 'fixture',
                        requirements: [],
                        scenarios: [],
                        scope: resourceScope,
                        workload: 'independent'
                    } ]
                }
            } ]
        } ]
    });
    const unit = { ...firstUnit(runtime), workerLifecycle: 'fresh-worker-per-unit' } as const;

    return createBatchRunCommand(runtime, [ leaseMember(unit) ]);
}

export const testNode = suite({
    ...testCaseMetadata,
    title: 'Worker pool command',
    children: [
        test({
            ...testCaseMetadata,
            title: 'batch commands collect files needed by the complete resource lifecycle',
            body(
                scope: TestScope
            ) {
                const collectedPlan = createCollectedPlan();
                const file = collectedPlan.files[0];
                scope.require.defined(file);
                const runtime = fakeWorkerRuntime({
                    ...collectedPlan,
                    files: [ file, {
                        ...file,
                        file: 'source/integration-tests/runtime/fixtures/delayed-pass.test.ts'
                    } ]
                });
                const { usesAssignedWork, command } = createBatchRunCommand(runtime, [
                    leaseMember(firstUnit(runtime))
                ]);

                scope.assert.false(usesAssignedWork);
                scope.assert.deepEqual(command.paths, [
                    'source/integration-tests/runtime/fixtures/passing.test.ts',
                    'source/integration-tests/runtime/fixtures/delayed-pass.test.ts'
                ]);

                return scope.assert.collect();
            }
        }),
        test({
            ...testCaseMetadata,
            title: 'fresh batches collect assigned files when resources are case-local',
            body(scope) {
                const expectedFile = 'source/integration-tests/runtime/fixtures/passing.test.ts';
                const assigned = freshBatchWithResourceScope('per-case');
                const shared = freshBatchWithResourceScope('per-suite');
                scope.assert.true(assigned.usesAssignedWork);
                scope.assert.deepEqual(assigned.command.paths, [ expectedFile ]);
                scope.assert.false(shared.usesAssignedWork);
                scope.assert.deepEqual(shared.command.paths, [ expectedFile, delayedTestFile ]);

                return scope.assert.collect();
            }
        }),
        test({
            ...testCaseMetadata,
            title: 'worker-pool command helpers read placement work',
            body(scope) {
                const runtime = fakeWorkerRuntime(createCollectedPlan());
                const plan = placementPlan(runtime);

                scope.assert.equal(firstPlanUnit(plan), plan.units[0]);
                scope.assert.deepEqual(
                    placementRunWork(plan),
                    plan.units.flatMap(function toWork(unit) {
                        return unit.work;
                    })
                );

                return scope.assert.collect();
            }
        }),
        test({
            ...testCaseMetadata,
            title: 'worker-pool command helpers build child host batch commands',
            body(scope) {
                const runtime = childHostRuntime(fakeWorkerRuntime(createCollectedPlan()));
                const unit = firstUnit(runtime);
                const { command } = createBatchRunCommand(runtime, [ leaseMember(unit) ]);

                scope.assert.deepEqual(command.hostProcess, {
                    kind: 'child',
                    nodeArguments: [ '--conditions=fixture' ]
                });
                scope.assert.deepEqual(command.paths, [
                    'source/integration-tests/runtime/fixtures/passing.test.ts'
                ]);

                return scope.assert.collect();
            }
        }),
        test({
            ...testCaseMetadata,
            title: 'worker-pool command helpers reject invalid placement inputs',
            body(scope) {
                const runtime = fakeWorkerRuntime(createCollectedPlan());

                scope.assert.throws(function readEmptyPlan() {
                    firstPlanUnit({ assignments: [], lanes: [], resourceOwnership: { owners: [] }, units: [] });
                }, {
                    message: 'Worker-pool resource acquisition requires a work unit.'
                });
                scope.assert.throws(function createCommandForVirtualCase() {
                    createRunCommand(runtime, unitWithoutFile(runtime));
                }, {
                    message: 'Worker-pool work units require file-backed cases.'
                });

                return scope.assert.collect();
            }
        })
    ]
});
