import { suite, test } from '@overkill-dev/test';
import { defaultPropertyPolicy } from '../engine/property-policy.ts';
import type { TestCase, TestPlan } from '../packages/engine/engine.entry-point.ts';
import { defineResource, withRuntime } from '../packages/test/resources.entry-point.ts';
import { defineBrowserDrivingRuntime } from '../resources/runtime-definition.ts';
import { definition } from '../test-support/benchmark-placement-fixture.ts';
import { createTestEngine } from '../test-support/create-test-engine.ts';
import { collectedRunPlanFromTestPlan } from './collected-run-plan.ts';
import { resolveTestPlanPropertyPolicy } from './property-collection.ts';
import { assertCollectedRunPlanMatchesTestFamily, assertTestPlanMatchesTestFamily } from './run-selection.ts';

const engine = createTestEngine();
const metadata = { annotations: {}, controls: {}, definitionLocations: [ { kind: 'unknown' } ] } as const;
const propertyRejection = {
    name: 'RunCollectionError',
    message: 'Runtime "browser" uses a browser, which property tests do not support.'
};

function unexpectedBody(): never {
    throw new Error('Admission must not execute bodies or acquire resources.');
}

const page = defineResource({
    name: 'page',
    scope: 'per-case',
    requirements: [],
    acquire: unexpectedBody,
    dispose: null
});
const browser = defineBrowserDrivingRuntime({ name: 'browser', dimensions: {}, requirements: [], resources: { page } });

function planFor(child: TestCase): TestPlan {
    return engine.createTestPlan(
        engine.createRoot({ title: 'root', annotations: {}, controls: {}, children: [ child ] })
    );
}

function browserBenchmarkPlan(): TestPlan {
    return planFor(engine.createBenchmarkTestCase({
        ...metadata,
        title: 'browser benchmark',
        definition: definition(),
        body: unexpectedBody,
        resourceBody: withRuntime(browser, unexpectedBody),
        workloads: [ { name: 'small', params: {} } ]
    }));
}

function integrationBrowserPropertyPlan(): TestPlan {
    const plan = planFor(engine.createPropertyTestCase({
        ...metadata,
        testFamily: 'integration',
        title: 'browser property',
        definition: { kind: 'property', settingsDeclarations: [ { kind: 'profile-default' } ] },
        body: withRuntime(browser, unexpectedBody)
    }));
    return resolveTestPlanPropertyPolicy(plan, {
        testFamily: 'integration',
        propertyPolicy: defaultPropertyPolicy,
        timeoutMilliseconds: 1000
    });
}

export const testNode = suite('Test family admission', [
    test('admits planned browser benchmarks to the benchmark family', function (scope) {
        const plan = browserBenchmarkPlan();
        assertTestPlanMatchesTestFamily(plan, 'benchmark');
        scope.assert.equal(plan.discoveredCases.length, 1);
        return scope.assert.collect();
    }),
    test('admits collected browser benchmarks to the benchmark family', function (scope) {
        const plan = collectedRunPlanFromTestPlan(browserBenchmarkPlan());
        assertCollectedRunPlanMatchesTestFamily(plan, 'benchmark');
        scope.assert.equal(plan.discoveredFiles.length, 1);
        return scope.assert.collect();
    }),
    test('rejects planned integration properties that use a browser', function (scope) {
        const plan = integrationBrowserPropertyPlan();
        scope.assert.throws(function admitProperty() {
            assertTestPlanMatchesTestFamily(plan, 'integration');
        }, propertyRejection);
        return scope.assert.collect();
    }),
    test('rejects collected integration properties that use a browser', function (scope) {
        const plan = collectedRunPlanFromTestPlan(integrationBrowserPropertyPlan());
        scope.assert.throws(function admitProperty() {
            assertCollectedRunPlanMatchesTestFamily(plan, 'integration');
        }, propertyRejection);
        return scope.assert.collect();
    })
]);
