import { suite, test } from '@overkill-dev/test';

import { caseIdentityKey } from '../test-backbone/identity.ts';
import type { WorkDistribution, WorkGroup } from '../config/types.ts';
import { invalidWorkDistributionConfigMessage } from '../config/work-distribution.ts';
import type { CaseId } from '../packages/engine/engine.entry-point.ts';
import { emptyWorkUnitResourceConstraints, type CollectedRunPlan, type WorkUnit } from './run-types.ts';
import { createWorkerPoolPlacementPlan } from './worker-pool-placement-planning.ts';
import { type WorkUnitPlanningInput, workUnitsFromCollectedPlan } from './work-unit-planning.ts';

const firstPath = 'source/integration-tests/runtime/fixtures/passing.test.ts';
const secondPath = 'source/integration-tests/runtime/fixtures/delayed-pass.test.ts';
const thirdPath = 'source/integration-tests/runtime/fixtures/generated-fast.test.ts';
const annotations = { ownership: [], tags: [] };
const controls = { capture: null, duplicateExecution: null, timeoutMilliseconds: null };
const fileSets = new Map([
    [ firstPath, 'fast' ],
    [ secondPath, 'slow' ],
    [ thirdPath, 'fast' ]
]);
const defaultUnitPolicy = {
    order: 'plan',
    scheduling: 'concurrent',
    workerLifecycle: 'reuse'
} as const;
const invalidGroupNameMessage = 'Invalid profile work group name "invalid/group". ' +
    'Profile file set names may only contain letters, numbers, dots, underscores, and hyphens.';

function collectedCase(title: string): CollectedRunPlan['files'][number]['cases'][number] {
    return {
        implementationDeclaration: null,

        skipReason: null,
        property: null,
        benchmark: null,
        workloadParameters: null,
        annotations,
        controls,
        definitionLocations: [ { kind: 'unknown' as const } ],
        params: title === 'second' ? '["slow"]' : null,
        resourceAttachments: {
            directResources: [],
            resourceGraph: [],
            runtimeGraphs: []
        },
        suitePath: title === 'first'
            ? [ { definitionLocations: [ { kind: 'unknown' as const } ], title: 'integration' } ]
            : [],
        testFamily: 'integration',
        title
    };
}

function collectedPlan(): CollectedRunPlan {
    return {
        implementations: null,

        family: null,
        defined: 2,
        discoveredFiles: [],
        files: [
            { cases: [ collectedCase('first') ], file: firstPath },
            { cases: [ collectedCase('second') ], file: secondPath }
        ],
        orphans: [],
        root: { annotations, controls, title: 'worker pool' }
    };
}

function collectedPlanWithEmptyFile(): CollectedRunPlan {
    return {
        ...collectedPlan(),
        files: [
            { cases: [], file: 'source/integration-tests/runtime/fixtures/empty.test.ts' },
            ...collectedPlan().files
        ]
    };
}

function collectedPlanWithRepeatedFastSet(): CollectedRunPlan {
    return {
        ...collectedPlan(),
        defined: 3,
        files: [
            { cases: [ collectedCase('first') ], file: firstPath },
            { cases: [ collectedCase('second') ], file: secondPath },
            { cases: [ collectedCase('third') ], file: thirdPath }
        ]
    };
}

function firstCaseId(): CaseId {
    return {
        file: firstPath,
        params: null,
        suite: [ 'integration' ],
        title: 'first'
    };
}

function secondCaseId(): CaseId {
    return {
        file: secondPath,
        params: '["slow"]',
        suite: [],
        title: 'second'
    };
}

function thirdCaseId(): CaseId {
    return {
        file: thirdPath,
        params: null,
        suite: [],
        title: 'third'
    };
}

function caseWorkUnit(testCase: CaseId): WorkUnit {
    const work = { familyVariant: null, case: testCase, runtimes: [], workload: null };

    return {
        group: null,
        id: { familyVariant: null, key: caseIdentityKey(testCase), mode: 'case', runtimes: [], workload: null },
        ...defaultUnitPolicy,
        resourceConstraints: emptyWorkUnitResourceConstraints,
        work: [ work ]
    };
}

function groupedCaseWorkUnit(testCase: CaseId, group: string): WorkUnit {
    return {
        ...caseWorkUnit(testCase),
        group
    };
}

function fileWorkUnit(testCase: CaseId, group: string | null): WorkUnit {
    const { file } = testCase;

    if (file === null) {
        throw new Error('File work unit fixture requires a file-backed case.');
    }

    return {
        group,
        id: { familyVariant: null, key: file, mode: 'file', runtimes: [], workload: null },
        ...defaultUnitPolicy,
        resourceConstraints: emptyWorkUnitResourceConstraints,
        work: [ { familyVariant: null, case: testCase, runtimes: [], workload: null } ]
    };
}

function groupWorkUnit(group: string, cases: readonly [CaseId, ...CaseId[]]): WorkUnit {
    const [ firstCase, ...remainingCases ] = cases;
    const firstWork = { familyVariant: null, case: firstCase, runtimes: [], workload: null };

    return {
        group,
        id: { familyVariant: null, key: group, mode: 'group', runtimes: [], workload: null },
        ...defaultUnitPolicy,
        resourceConstraints: emptyWorkUnitResourceConstraints,
        work: [
            firstWork,
            ...remainingCases.map(function toWork(testCase) {
                return { familyVariant: null, case: testCase, runtimes: [], workload: null };
            })
        ]
    };
}

function fileSetForFile(file: string): string | null {
    return fileSets.get(file) ?? null;
}

function workGroup(name: string, groupFileSets: readonly [string, ...string[]]): WorkGroup {
    return {
        caseWeight: 1,
        fileSets: groupFileSets,
        granularity: 'group',
        name,
        order: 'profile-default',
        scheduling: 'profile-default',
        workerLifecycle: 'profile-default'
    };
}

function workGroupWithGranularity(
    name: string,
    groupFileSets: readonly [string, ...string[]],
    granularity: WorkGroup['granularity']
): WorkGroup {
    return {
        ...workGroup(name, groupFileSets),
        granularity
    };
}

function workGroupWithOrder(
    name: string,
    groupFileSets: readonly [string, ...string[]],
    granularity: WorkGroup['granularity'],
    order: WorkGroup['order']
): WorkGroup {
    return {
        ...workGroupWithGranularity(name, groupFileSets, granularity),
        order
    };
}

function workGroupWithPolicyOverrides(
    name: string,
    groupFileSets: readonly [string, ...string[]]
): WorkGroup {
    return {
        ...workGroupWithGranularity(name, groupFileSets, 'file'),
        scheduling: 'serial',
        workerLifecycle: 'fresh-worker-per-unit'
    };
}

function planningInput(
    selectedPlan: CollectedRunPlan,
    workDistribution: WorkDistribution,
    fileSetLookup: (file: string) => string | null
): WorkUnitPlanningInput {
    return {
        runConstraints: emptyWorkUnitResourceConstraints,
        fileSetForFile: fileSetLookup,
        order: 'plan',
        seed: { value: 1n },
        selectedPlan,
        scheduling: 'concurrent',
        workDistribution,
        workerLifecycle: 'reuse'
    };
}

export const testNode = suite('Worker pool work distribution', [
    test('worker-pool planning creates case work units', function (scope) {
        const actual = workUnitsFromCollectedPlan(planningInput(collectedPlan(), { mode: 'case' }, fileSetForFile));
        scope.assert.deepEqual(
            actual,
            [ caseWorkUnit(firstCaseId()), caseWorkUnit(secondCaseId()) ]
        );

        return scope.assert.collect();
    }),
    test('worker-pool planning applies group overrides with unmatched file fallback', function (scope) {
        const fastFileUnit = {
            ...fileWorkUnit(firstCaseId(), 'fast-files'),
            scheduling: 'serial',
            workerLifecycle: 'fresh-worker-per-unit'
        } as const;

        const actual2 = workUnitsFromCollectedPlan(planningInput(
            collectedPlanWithEmptyFile(),
            {
                groups: [
                    workGroup('empty-group', [ 'empty' ]),
                    workGroupWithPolicyOverrides('fast-files', [ 'fast' ])
                ],
                mode: 'group',
                unmatched: 'file'
            },
            fileSetForFile
        ));
        scope.assert.deepEqual(
            actual2,
            [
                fastFileUnit,
                fileWorkUnit(secondCaseId(), null)
            ]
        );

        return scope.assert.collect();
    }),
    test('worker-pool planning creates grouped work units', function (scope) {
        const actual3 = workUnitsFromCollectedPlan(planningInput(
            collectedPlan(),
            {
                groups: [
                    workGroup('fast', [ 'fast' ]),
                    workGroup('slow', [ 'slow' ])
                ],
                mode: 'group',
                unmatched: 'reject'
            },
            fileSetForFile
        ));
        scope.assert.deepEqual(
            actual3,
            [
                groupWorkUnit('fast', [ firstCaseId() ]),
                groupWorkUnit('slow', [ secondCaseId() ])
            ]
        );
        scope.assert.throws(function planUnmatchedGroup() {
            workUnitsFromCollectedPlan(planningInput(
                collectedPlan(),
                {
                    groups: [ workGroup('fast', [ 'fast' ]) ],
                    mode: 'group',
                    unmatched: 'reject'
                },
                fileSetForFile
            ));
        }, {
            message:
                'Execution plan is incompatible: Grouped work distribution has no group for file set "slow" selected by "source/integration-tests/runtime/fixtures/delayed-pass.test.ts".'
        });

        return scope.assert.collect();
    }),
    test('worker-pool planning applies named group granularity', function (scope) {
        const actual4 = workUnitsFromCollectedPlan(planningInput(
            collectedPlan(),
            {
                groups: [
                    workGroupWithGranularity('fast-files', [ 'fast' ], 'file'),
                    workGroupWithGranularity('slow-cases', [ 'slow' ], 'case')
                ],
                mode: 'group',
                unmatched: 'reject'
            },
            fileSetForFile
        ));
        scope.assert.deepEqual(
            actual4,
            [
                fileWorkUnit(firstCaseId(), 'fast-files'),
                groupedCaseWorkUnit(secondCaseId(), 'slow-cases')
            ]
        );

        return scope.assert.collect();
    }),
    test('worker-pool planning falls back to file units for unmatched sets', function (scope) {
        const actual5 = workUnitsFromCollectedPlan(planningInput(
            collectedPlan(),
            {
                groups: [ workGroup('fast', [ 'fast' ]) ],
                mode: 'group',
                unmatched: 'file'
            },
            fileSetForFile
        ));
        scope.assert.deepEqual(
            actual5,
            [
                groupWorkUnit('fast', [ firstCaseId() ]),
                fileWorkUnit(secondCaseId(), null)
            ]
        );

        return scope.assert.collect();
    }),
    test('worker-pool planning applies group-local order inside profile order slots', function (scope) {
        const units = workUnitsFromCollectedPlan(planningInput(
            collectedPlanWithRepeatedFastSet(),
            {
                groups: [
                    workGroupWithOrder('fast-cases', [ 'fast' ], 'case', 'seeded'),
                    workGroupWithGranularity('slow-cases', [ 'slow' ], 'case')
                ],
                mode: 'group',
                unmatched: 'reject'
            },
            fileSetForFile
        ));

        scope.assert.deepEqual(
            units.map(function toUnitKey(unit) {
                return unit.id.key;
            }),
            [
                caseIdentityKey(thirdCaseId()),
                caseIdentityKey(secondCaseId()),
                caseIdentityKey(firstCaseId())
            ]
        );

        return scope.assert.collect();
    }),
    test('worker-pool planning rejects grouped work without file-set ownership', function (scope) {
        scope.assert.throws(function planWithoutFileSetLookup() {
            workUnitsFromCollectedPlan(planningInput(
                collectedPlan(),
                {
                    groups: [ workGroup('fast', [ 'fast' ]) ],
                    mode: 'group',
                    unmatched: 'reject'
                },
                function noFileSet() {
                    return null;
                }
            ));
        }, {
            message:
                'Execution plan is incompatible: Grouped work distribution requires a file set for "source/integration-tests/runtime/fixtures/passing.test.ts".'
        });
        const actual6 = workUnitsFromCollectedPlan(planningInput(
            collectedPlanWithEmptyFile(),
            {
                groups: [
                    workGroup('fast', [ 'fast' ]),
                    workGroup('slow', [ 'slow' ])
                ],
                mode: 'group',
                unmatched: 'reject'
            },
            fileSetForFile
        ));
        scope.assert.deepEqual(
            actual6,
            [
                groupWorkUnit('fast', [ firstCaseId() ]),
                groupWorkUnit('slow', [ secondCaseId() ])
            ]
        );

        return scope.assert.collect();
    }),
    test('worker-pool placement rejects invalid available parallelism', function (scope) {
        for (const availableParallelism of [ Number.NaN, 0 ]) {
            scope.assert.throws(function rejectInvalidParallelism() {
                createWorkerPoolPlacementPlan({
                    runConstraints: emptyWorkUnitResourceConstraints,
                    assignmentPolicy: 'case-count-balanced',
                    availableParallelism,
                    profileMaximumWorkers: null,
                    requestedWorkers: null,
                    fileSetForFile,
                    order: 'plan',
                    seed: { value: 1n },
                    selectedPlan: collectedPlan(),
                    scheduling: 'concurrent',
                    workDistribution: { mode: 'file' },
                    workerLifecycle: 'reuse'
                });
            }, { message: 'Available parallelism must be a positive safe integer.' });
        }

        return scope.assert.collect();
    }),
    test('worker-pool distribution config rejects invalid group names', function (scope) {
        scope.assert.equal(
            invalidWorkDistributionConfigMessage(
                {
                    assignmentPolicy: 'case-count-balanced',
                    dispatchPolicy: 'dynamic-lease',
                    hedging: { mode: 'off' },
                    hostProcess: { kind: 'direct' },
                    maxConcurrency: 5,
                    maxWorkers: null,
                    processModel: 'worker-pool',
                    scheduling: 'concurrent',
                    workDistribution: {
                        groups: [ workGroup('invalid/group', [ 'fast' ]) ],
                        mode: 'group',
                        unmatched: 'reject'
                    },
                    workerLifecycle: 'reuse'
                },
                {
                    sets: {
                        fast: {
                            exclude: [],
                            include: [ firstPath ]
                        }
                    }
                }
            ),
            invalidGroupNameMessage
        );

        return scope.assert.collect();
    })
]);
