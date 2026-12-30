import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { suite, test, type TestScope } from '@overkill-dev/test';

import { createCaseId, createDefaultWorkId } from './identity.ts';
import type { TestPlan, TestPlanCase } from './test-plan.ts';
import { expandRuntimeMatrices } from './runtime-matrix-expansion.ts';

const definitionLocation = { kind: 'unknown' as const };
const caseId = createCaseId('matrix.test.ts', [], 'runs on every variant', null);

function testCaseWithRuntimeGraphs(runtimeGraphs: TestPlanCase['resourceAttachments']['runtimeGraphs']): TestPlanCase {
    return {
        bodyOrigin: null,
        workloadParameters: null,
        annotations: { ownership: [], tags: [] },
        controls: { capture: null, duplicateExecution: null, timeoutMilliseconds: null },
        definitionLocations: [ definitionLocation ],
        execution: { kind: 'skip', reason: 'planning only' },
        id: caseId,
        resourceAttachments: {
            directResources: [ { key: 'scratch', resourceName: 'scratch' } ],
            resourceGraph: [
                {
                    workload: 'independent' as const,
                    dependencies: [ 'scratch-root' ],
                    handleTransport: 'local',
                    name: 'scratch',
                    requirements: [],
                    scenarios: [],
                    scope: 'per-case'
                },
                {
                    workload: 'independent' as const,
                    dependencies: [],
                    handleTransport: 'local',
                    name: 'scratch-root',
                    requirements: [],
                    scenarios: [],
                    scope: 'per-case'
                },
                {
                    workload: 'independent' as const,
                    dependencies: [],
                    handleTransport: 'local',
                    name: 'database-26',
                    requirements: [],
                    scenarios: [],
                    scope: 'per-case'
                },
                {
                    workload: 'independent' as const,
                    dependencies: [],
                    handleTransport: 'local',
                    name: 'database-27',
                    requirements: [],
                    scenarios: [],
                    scope: 'per-case'
                },
                {
                    workload: 'independent' as const,
                    dependencies: [],
                    handleTransport: 'local',
                    name: 'browser-chromium',
                    requirements: [],
                    scenarios: [],
                    scope: 'per-case'
                },
                {
                    workload: 'independent' as const,
                    dependencies: [],
                    handleTransport: 'local',
                    name: 'browser-firefox',
                    requirements: [],
                    scenarios: [],
                    scope: 'per-case'
                },
                {
                    workload: 'independent' as const,
                    dependencies: [ 'remote-sidecar' ],
                    handleTransport: 'local',
                    name: 'sidecar',
                    requirements: [],
                    scenarios: [],
                    scope: 'per-case'
                },
                {
                    workload: 'independent' as const,
                    dependencies: [],
                    handleTransport: 'local',
                    name: 'unused',
                    requirements: [],
                    scenarios: [],
                    scope: 'per-case'
                }
            ],
            runtimeGraphs
        },
        suitePath: [],
        testFamily: 'integration',
        workId: createDefaultWorkId(caseId)
    };
}

function testPlan(testCase: TestPlanCase): TestPlan {
    return {
        cases: [ testCase ],
        defined: 1,
        discoveredCases: [ testCase ],
        orphans: [],
        root: {
            annotations: { ownership: [], tags: [] },
            controls: { capture: null, duplicateExecution: null, timeoutMilliseconds: null },
            title: 'matrix'
        }
    };
}

function matrixRuntimeGraph(): TestPlanCase['resourceAttachments']['runtimeGraphs'][number] {
    return {
        kind: 'runtime-matrix',
        name: 'node',
        resources: [ { key: 'database', resourceName: 'database-26' } ],
        variants: [
            {
                id: 'node-26',
                runtime: {
                    bodyTarget: null,
                    dimensions: { node: '26' },
                    kind: 'runtime',
                    name: 'node-26',
                    requirements: [],
                    scenarioBindings: [],
                    resources: [ { key: 'database', resourceName: 'database-26' } ]
                }
            },
            {
                id: 'node-27',
                runtime: {
                    bodyTarget: null,
                    dimensions: { node: '27' },
                    kind: 'runtime',
                    name: 'node-27',
                    requirements: [],
                    scenarioBindings: [],
                    resources: [ { key: 'database', resourceName: 'database-27' } ]
                }
            }
        ]
    };
}

function browserRuntimeGraph(): TestPlanCase['resourceAttachments']['runtimeGraphs'][number] {
    return {
        kind: 'runtime-matrix',
        name: 'browser',
        resources: [ { key: 'page', resourceName: 'browser-chromium' } ],
        variants: [
            {
                id: 'chromium',
                runtime: {
                    bodyTarget: null,
                    dimensions: { engine: 'chromium' },
                    kind: 'runtime',
                    name: 'chromium',
                    requirements: [],
                    scenarioBindings: [],
                    resources: [ { key: 'page', resourceName: 'browser-chromium' } ]
                }
            },
            {
                id: 'firefox',
                runtime: {
                    bodyTarget: null,
                    dimensions: { engine: 'firefox' },
                    kind: 'runtime',
                    name: 'firefox',
                    requirements: [],
                    scenarioBindings: [],
                    resources: [ { key: 'page', resourceName: 'browser-firefox' } ]
                }
            }
        ]
    };
}

function sidecarRuntimeGraph(): TestPlanCase['resourceAttachments']['runtimeGraphs'][number] {
    return {
        bodyTarget: null,
        dimensions: { service: 'sidecar' },
        kind: 'runtime',
        name: 'sidecar',
        requirements: [],
        scenarioBindings: [],
        resources: [ { key: 'server', resourceName: 'sidecar' } ]
    };
}

function scenarioSidecarRuntimeGraph(value: string): TestPlanCase['resourceAttachments']['runtimeGraphs'][number] {
    return {
        bodyTarget: null,
        dimensions: { service: 'sidecar' },
        kind: 'runtime',
        name: 'sidecar',
        requirements: [],
        resources: [ { key: 'server', resourceName: 'sidecar' } ],
        scenarioBindings: [ {
            default: 'default',
            name: 'api',
            owner: { path: [ 'api' ], resourceName: 'sidecar' },
            timing: 'request-routed',
            value,
            values: [ 'default', 'payments-500' ]
        } ]
    };
}

const assertScenarioRuntimeIdentities = defineCompositeAssertion({
    name: 'scenario runtime identities',
    assert(check, defaultExpansion: TestPlan, selectedExpansion: TestPlan) {
        const defaultRuntime = defaultExpansion.cases[0].workId.runtimes[0];
        if (defaultRuntime === undefined) {
            return check.defined(defaultRuntime);
        }
        const selectedRuntime = selectedExpansion.cases[0].workId.runtimes[0];
        if (selectedRuntime === undefined) {
            return check.defined(selectedRuntime);
        }
        return check.group([
            check.deepEqual(defaultRuntime.scenarios, { api: 'default' }),
            check.deepEqual(selectedRuntime.scenarios, { api: 'payments-500' })
        ]);
    }
});

export const testNode = suite('Runtime matrix expansion', [
    test('expands one matrix into work identities and selected resources', function (scope) {
        const plan = testPlan(testCaseWithRuntimeGraphs([ matrixRuntimeGraph(), sidecarRuntimeGraph() ]));
        const expanded = expandRuntimeMatrices(
            plan
        );

        scope.assert.equal(expanded.cases.length, 2);
        scope.assert.deepEqual(
            expanded.cases.map(function variantId(testCase) {
                return testCase.workId.runtimes.map(function runtime(runtimeId) {
                    return runtimeId.variantId;
                });
            }),
            [ [ 'node-26', null ], [ 'node-27', null ] ]
        );
        scope.assert.deepEqual(
            expanded.cases.map(function resourceNames(testCase) {
                return testCase.resourceAttachments.resourceGraph.map(function resourceName(resource) {
                    return resource.name;
                });
            }),
            [
                [ 'scratch', 'scratch-root', 'database-26', 'sidecar' ],
                [ 'scratch', 'scratch-root', 'database-27', 'sidecar' ]
            ]
        );
        scope.assert.deepEqual(
            expanded.discoveredCases.map(function variantId(testCase) {
                return testCase.workId.runtimes.map(function runtime(runtimeId) {
                    return runtimeId.variantId;
                });
            }),
            [ [ 'node-26', null ], [ 'node-27', null ] ]
        );
        scope.assert.deepEqual(
            expanded.cases.map(function runtimeResources(testCase) {
                return testCase.resourceAttachments.runtimeGraphs.map(
                    function runtimeGraphResources(runtimeGraph) {
                        return runtimeGraph.resources.map(function runtimeResource(resource) {
                            return resource.resourceName;
                        });
                    }
                );
            }),
            [ [ [ 'database-26' ], [ 'sidecar' ] ], [ [ 'database-27' ], [ 'sidecar' ] ] ]
        );

        return scope.assert.collect();
    }),
    test('preserves cases without matrices', function (scope) {
        const testCase = testCaseWithRuntimeGraphs([]);
        const expanded = expandRuntimeMatrices(testPlan(testCase));

        scope.assert.equal(expanded.cases[0], testCase);
        scope.assert.equal(expanded.discoveredCases[0], testCase);

        return scope.assert.collect();
    }),
    test('expands leaf runtimes into fixed work identities', function (scope: TestScope) {
        const plan2 = testPlan(testCaseWithRuntimeGraphs([ sidecarRuntimeGraph() ]));
        const expanded = expandRuntimeMatrices(plan2);
        const firstCase = expanded.cases[0];

        scope.assert.equal(expanded.cases.length, 1);
        scope.require.defined(firstCase);
        scope.assert.deepEqual(firstCase.workId.runtimes, [
            {
                bodyTarget: null,
                dimensions: { service: 'sidecar' },
                name: 'sidecar',
                scenarios: {},
                variantId: null
            }
        ]);
        scope.assert.deepEqual(
            firstCase.resourceAttachments.resourceGraph.map(function resourceName(resource) {
                return resource.name;
            }),
            [ 'scratch', 'scratch-root', 'sidecar' ]
        );

        return scope.assert.collect();
    }),
    test('expands multiple matrices as a cartesian product', function (scope) {
        const plan3 = testPlan(testCaseWithRuntimeGraphs([
            browserRuntimeGraph(),
            matrixRuntimeGraph()
        ]));
        const expanded = expandRuntimeMatrices(plan3);

        scope.assert.equal(expanded.cases.length, 4);
        scope.assert.deepEqual(
            expanded.cases.map(function runtimeVariants(testCase) {
                return testCase.workId.runtimes.map(function runtime(runtimeId) {
                    return [ runtimeId.name, runtimeId.variantId ];
                });
            }),
            [
                [ [ 'browser', 'chromium' ], [ 'node', 'node-26' ] ],
                [ [ 'browser', 'chromium' ], [ 'node', 'node-27' ] ],
                [ [ 'browser', 'firefox' ], [ 'node', 'node-26' ] ],
                [ [ 'browser', 'firefox' ], [ 'node', 'node-27' ] ]
            ]
        );
        scope.assert.deepEqual(
            expanded.cases.map(function resourceNames(testCase) {
                return testCase.resourceAttachments.resourceGraph.map(function resourceName(resource) {
                    return resource.name;
                });
            }),
            [
                [ 'scratch', 'scratch-root', 'database-26', 'browser-chromium' ],
                [ 'scratch', 'scratch-root', 'database-27', 'browser-chromium' ],
                [ 'scratch', 'scratch-root', 'database-26', 'browser-firefox' ],
                [ 'scratch', 'scratch-root', 'database-27', 'browser-firefox' ]
            ]
        );

        return scope.assert.collect();
    }),
    test('records scenario bindings without expanding scenario catalogs', function (scope) {
        const plan4 = testPlan(testCaseWithRuntimeGraphs([
            scenarioSidecarRuntimeGraph('default')
        ]));
        const defaultExpansion = expandRuntimeMatrices(plan4);
        const plan5 = testPlan(testCaseWithRuntimeGraphs([
            scenarioSidecarRuntimeGraph('payments-500')
        ]));
        const selectedExpansion = expandRuntimeMatrices(plan5);

        scope.assert.equal(defaultExpansion.cases.length, 1);
        scope.assert.equal(selectedExpansion.cases.length, 1);
        scope.assert(assertScenarioRuntimeIdentities, defaultExpansion, selectedExpansion);

        return scope.assert.collect();
    }),
    test('expands separate matrix wrappers as a cartesian product', function (scope) {
        const plan6 = testPlan(testCaseWithRuntimeGraphs([
            matrixRuntimeGraph(),
            browserRuntimeGraph()
        ]));
        const expanded = expandRuntimeMatrices(plan6);

        scope.assert.equal(expanded.cases.length, 4);

        return scope.assert.collect();
    })
]);
