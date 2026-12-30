import { suite, table, test } from '@overkill-dev/test';
import { describeBrowserFamilyViolation } from './browser-family-boundary.ts';
import type {
    TestBodyLeafRuntimeSummary,
    TestBodyResourceAttachments,
    TestBodyRuntimeSummary
} from './test-body-resource-attachment.ts';
import type { BodyTarget } from './identity.ts';

function runtime(name: string, bodyTarget: BodyTarget | null): TestBodyLeafRuntimeSummary {
    return {
        name,
        bodyTarget,
        dimensions: {},
        kind: 'runtime',
        requirements: [],
        resources: [],
        scenarioBindings: []
    };
}

function attached(runtimeGraphs: readonly TestBodyRuntimeSummary[]): TestBodyResourceAttachments {
    return { directResources: [], resourceGraph: [], runtimeGraphs };
}

const browser = runtime('browser', 'host');
const page = runtime('page', 'browser-document');
const plain = runtime('plain', null);
const engines = {
    kind: 'runtime-matrix',
    name: 'engines',
    resources: [],
    variants: [ { id: 'plain', runtime: plain }, { id: 'browser', runtime: browser } ]
} as const;

const benchmarkRequired = 'Runtime "browser" uses a browser. ' +
    'Benchmarks that use a browser need the "benchmark" test family, not "integration".';

function integrationRequired(runtimeName: string, family: string): string {
    return `Runtime "${runtimeName}" uses a browser. ` +
        `Tests that use a browser need the "integration" test family, not "${family}".`;
}

export const testNode = suite('Browser family boundary', [
    table({
        title: 'accepts',
        cases: [
            { description: 'a host-driven test in integration', runtimes: [ browser ], family: 'integration' },
            { description: 'a page test in integration', runtimes: [ page ], family: 'integration' },
            { description: 'a runtime without a target in microtest', runtimes: [ plain ], family: 'microtest' },
            { description: 'a test without a runtime in property', runtimes: [], family: 'property' }
        ],
        caseTitle({ description }) {
            return description;
        },
        test(scope) {
            const { runtimes, family } = scope.parameters;
            const violation = describeBrowserFamilyViolation(
                { resourceAttachments: attached(runtimes), workload: 'test' },
                family
            );
            scope.assert.equal(violation, null);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'requires integration for tests in',
        cases: [ 'microtest', 'property', 'benchmark', '@example/custom' ],
        caseTitle: String,
        test(scope) {
            const family = scope.parameters;
            const violation = describeBrowserFamilyViolation(
                { resourceAttachments: attached([ browser ]), workload: 'test' },
                family
            );
            scope.assert.equal(violation, integrationRequired('browser', family));
            return scope.assert.collect();
        }
    }),
    table({
        title: 'finds the browser in',
        cases: [
            { description: 'a runtime that runs bodies in a page', runtimes: [ page ], name: 'page' },
            { description: 'a runtime attached next to others', runtimes: [ plain, browser ], name: 'browser' },
            { description: 'a later matrix variant', runtimes: [ engines ], name: 'browser' }
        ],
        caseTitle({ description }) {
            return description;
        },
        test(scope) {
            const { runtimes, name } = scope.parameters;
            const violation = describeBrowserFamilyViolation(
                { resourceAttachments: attached(runtimes), workload: 'test' },
                'microtest'
            );
            scope.assert.equal(violation, integrationRequired(name, 'microtest'));
            return scope.assert.collect();
        }
    }),
    test('accepts benchmarks in the benchmark family', function (scope) {
        const violation = describeBrowserFamilyViolation(
            { resourceAttachments: attached([ browser ]), workload: 'benchmark' },
            'benchmark'
        );
        scope.assert.equal(violation, null);
        return scope.assert.collect();
    }),
    test('requires the benchmark family for benchmarks', function (scope) {
        const violation = describeBrowserFamilyViolation(
            { resourceAttachments: attached([ browser ]), workload: 'benchmark' },
            'integration'
        );
        scope.assert.equal(violation, benchmarkRequired);
        return scope.assert.collect();
    }),
    table({
        title: 'rejects property tests in',
        cases: [ 'property', 'integration' ],
        caseTitle: String,
        test(scope) {
            const violation = describeBrowserFamilyViolation(
                { resourceAttachments: attached([ browser ]), workload: 'property' },
                scope.parameters
            );
            scope.assert.equal(violation, 'Runtime "browser" uses a browser, which property tests do not support.');
            return scope.assert.collect();
        }
    })
]);
