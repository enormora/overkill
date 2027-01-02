import { suite, table, test } from '@overkill-dev/test';
import { defineBodyReference } from './body-reference.ts';
import { BodyPlacementError, runsInBrowserDocument } from './body-placement.ts';
import { createCaseId, createDefaultWorkId, type BodyTarget } from './identity.ts';
import { expandRuntimeMatrices } from './runtime-matrix-expansion.ts';
import type { TestBodyLeafRuntimeSummary, TestBodyResourceSummary } from './test-body-resource-attachment.ts';
import { propertyExecutionForDefinition } from './test-body.ts';
import type { TestPlan, TestPlanCase } from './test-plan.ts';

const caseId = createCaseId('placement.test.ts', [], 'places its body', null);
const caseLabel = 'placement.test.ts: places its body';

function resource(name: string, scope: string, dependencies: readonly string[]): TestBodyResourceSummary {
    return {
        name,
        scope,
        dependencies,
        handleTransport: 'local',
        requirements: [],
        scenarios: [],
        workload: 'independent'
    };
}

const resourceGraph = [
    resource('browser process', 'shared-per-worker', []),
    resource('page document', 'per-case', [ 'browser process' ]),
    resource('per-case store', 'per-case', []),
    resource('shared store', 'per-run', []),
    resource('store client', 'per-case', [ 'shared store' ])
];

function runtime(
    name: string,
    bodyTarget: BodyTarget | null,
    resourceNames: readonly string[]
): TestBodyLeafRuntimeSummary {
    return {
        name,
        bodyTarget,
        dimensions: {},
        kind: 'runtime',
        requirements: [],
        scenarioBindings: [],
        resources: resourceNames.map(function attach(resourceName) {
            return { key: resourceName, resourceName };
        })
    };
}

const page = runtime('page', 'browser-document', [ 'page document' ]);
const secondPage = runtime('second page', 'browser-document', []);
const browser = runtime('browser', 'host', []);
const secondBrowser = runtime('second browser', 'host', []);
const plain = runtime('plain', null, []);

type Placement = Pick<TestPlanCase, 'execution'> & {
    readonly runtimes: TestPlanCase['resourceAttachments']['runtimeGraphs'];
    readonly resources: readonly string[];
};

const skipped = { kind: 'skip', reason: 'planning only' } as const;

function planWith(placement: Placement): TestPlan {
    const testCase: TestPlanCase = {
        bodyOrigin: null,
        workloadParameters: null,
        annotations: { ownership: [], tags: [] },
        controls: { capture: null, duplicateExecution: null, timeoutMilliseconds: null },
        definitionLocations: [ { kind: 'unknown' } ],
        execution: placement.execution,
        id: caseId,
        resourceAttachments: {
            resourceGraph,
            runtimeGraphs: placement.runtimes,
            directResources: placement.resources.map(function attach(resourceName) {
                return { key: resourceName, resourceName };
            })
        },
        suitePath: [],
        testFamily: 'integration',
        workId: createDefaultWorkId(caseId)
    };
    return {
        cases: [ testCase ],
        defined: 1,
        discoveredCases: [ testCase ],
        orphans: [],
        root: {
            annotations: { ownership: [], tags: [] },
            controls: { capture: null, duplicateExecution: null, timeoutMilliseconds: null },
            title: 'placement'
        }
    };
}

function planningOutcome(placement: Placement): string {
    try {
        expandRuntimeMatrices(planWith(placement));
        return 'accepted';
    } catch (error: unknown) {
        if (error instanceof BodyPlacementError) {
            return error.message;
        }
        throw error;
    }
}

const referencedBody = defineBodyReference({
    module: { moduleUrl: 'file:///synthetic/body.ts', exportName: 'body' },
    realm: 'host',
    version: '1',
    input: null,
    dynamicModules: [],
    parseInput() {
        return null;
    }
});

const benchmarkDefinition = {
    timeline: null,
    normalization: {},
    lifecycle: null,
    kind: 'benchmark',
    workloads: [],
    measurement: { mode: 'module' },
    diagnostics: [],
    budgets: {},
    policy: {
        confidenceLevel: 0.95,
        relativePrecision: 0.1,
        absolutePrecision: {},
        minimumSamples: 2,
        maximumSamples: 4
    }
} as const;

function neverRun(): never {
    throw new Error('Planning must not run a body.');
}

export const testNode = suite('Body placement', [
    table({
        title: 'accepts',
        cases: [
            { description: 'two host runtimes', runtimes: [ browser, secondBrowser ], resources: [] },
            { description: 'a document with a runtime without a target', runtimes: [ page, plain ], resources: [] },
            { description: 'a document with a per-case resource', runtimes: [ page ], resources: [ 'per-case store' ] },
            { description: 'a shared resource on the host', runtimes: [ browser ], resources: [ 'store client' ] }
        ],
        test(scope) {
            const { runtimes, resources } = scope.parameters;
            scope.assert.equal(planningOutcome({ execution: skipped, runtimes, resources }), 'accepted');
            return scope.assert.collect();
        }
    }),
    table({
        title: 'rejects',
        cases: [
            {
                description: 'a document with a host runtime',
                runtimes: [ page, browser ],
                resources: [],
                message: 'Runtimes "page" and "browser" run test bodies in a browser document and on the host. ' +
                    'A test can use only one of them.'
            },
            {
                description: 'two documents',
                runtimes: [ page, secondPage ],
                resources: [],
                message: 'Runtimes "page" and "second page" each run test bodies in their own browser document. ' +
                    'A test can use only one of them.'
            },
            {
                description: 'a document with a shared resource',
                runtimes: [ page ],
                resources: [ 'shared store' ],
                message: 'Runtime "page" runs test bodies in a browser document, where only per-case resources ' +
                    'are supported. Resource "shared store" is per-run.'
            },
            {
                description: 'a document with a shared dependency of a per-case resource',
                runtimes: [ page ],
                resources: [ 'store client' ],
                message: 'Runtime "page" runs test bodies in a browser document, where only per-case resources ' +
                    'are supported. Resource "shared store" is per-run.'
            },
            {
                description: 'a document with a shared resource of another runtime',
                runtimes: [ page, runtime('storage', null, [ 'shared store' ]) ],
                resources: [],
                message: 'Runtime "page" runs test bodies in a browser document, where only per-case resources ' +
                    'are supported. Resource "shared store" is per-run.'
            }
        ],
        test(scope) {
            const { runtimes, resources, message } = scope.parameters;
            scope.assert.equal(
                planningOutcome({ execution: skipped, runtimes, resources }),
                `${caseLabel}: ${message}`
            );
            return scope.assert.collect();
        }
    }),
    table({
        title: 'rejects in a browser document',
        cases: [
            {
                description: 'benchmarks',
                unsupported: 'benchmarks',
                execution: {
                    kind: 'body' as const,
                    bodyMode: 'benchmark' as const,
                    body: neverRun,
                    resourceBody: neverRun,
                    definition: benchmarkDefinition,
                    workloads: []
                }
            },
            {
                description: 'property bodies',
                unsupported: 'property tests',
                execution: propertyExecutionForDefinition(neverRun, {
                    kind: 'property',
                    settingsDeclarations: [ { kind: 'profile-default' } ]
                })
            },
            {
                description: 'referenced bodies',
                unsupported: 'referenced test bodies',
                execution: { kind: 'body' as const, bodyMode: 'builder' as const, body: referencedBody }
            }
        ],
        test(scope) {
            const { execution, unsupported } = scope.parameters;
            const problem = `which does not support ${unsupported}.`;
            scope.assert.equal(
                planningOutcome({ execution, runtimes: [ page ], resources: [] }),
                `${caseLabel}: Runtime "page" runs test bodies in a browser document, ${problem}`
            );
            return scope.assert.collect();
        }
    }),
    test('evaluates every matrix combination separately', function (scope) {
        const conflictMessage = 'Runtimes "engines" and "browser" run test bodies in a browser document and on ' +
            'the host. A test can use only one of them.';
        const engines = {
            kind: 'runtime-matrix',
            name: 'engines',
            resources: [],
            variants: [ { id: 'page', runtime: page }, { id: 'plain', runtime: plain } ]
        } as const;
        scope.assert.equal(
            planningOutcome({ execution: skipped, runtimes: [ engines, browser ], resources: [] }),
            `${caseLabel}: ${conflictMessage}`
        );
        return scope.assert.collect();
    }),
    table({
        title: 'recognizes work that runs in a browser document',
        cases: [
            { description: 'document and plain runtimes', runtimes: [ plain, page ], expected: true },
            { description: 'a host runtime', runtimes: [ browser ], expected: false },
            { description: 'no runtime', runtimes: [], expected: false }
        ],
        test(scope) {
            const { runtimes, expected } = scope.parameters;
            const plan = expandRuntimeMatrices(planWith({ execution: skipped, runtimes, resources: [] }));
            scope.assert.equal(runsInBrowserDocument(plan.cases[0].workId), expected);
            return scope.assert.collect();
        }
    })
]);
