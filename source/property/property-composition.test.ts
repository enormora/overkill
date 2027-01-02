import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { suite, test, type TestScope } from '@overkill-dev/test';
import { type EngineCaseBody, createTestEngine } from '../test-support/create-test-engine.ts';
import {
    createRoot,
    createTestPlan,
    createWorkloadTestCase,
    type TestNode as SubjectTestNode,
    stampTestNodeFamily,
    readTestBodyFamily,
    type TestPlan,
    type TestPlanCase
} from '../packages/engine/engine.entry-point.ts';

import { withResource, withRuntime, defineResource, defineRuntime } from '../packages/test/resources.entry-point.ts';

import { unexecutedGenerator } from '../test-support/property-generator.ts';

import { defaultPropertyPolicy } from '../engine/property-policy.ts';
import { resolveTestPlanCollectionPolicy } from '../run/run-selection.ts';
import {
    createTestFacade,
    test as subjectTest,
    table as subjectTable,
    suite as subjectSuite
} from '../packages/test/test.entry-point.ts';
import { property, withProperties } from './property-authoring.ts';

function planFor(node: SubjectTestNode): TestPlan {
    return createTestPlan(createRoot({ annotations: {}, children: [ node ], controls: {}, title: 'composition root' }));
}

function unexpectedBody(): never {
    throw new Error('Nested body must not execute.');
}

const assertUnavailableResourceProperty = defineCompositeAssertion({
    name: 'unavailable resource property',
    async assert(check, body: EngineCaseBody) {
        const plan = planFor(subjectTest('resource property', body));
        const initialChecks = check.group([
            check.equal(plan.cases[0].testFamily, 'property'),
            check.deepEqual(plan.cases[0].resourceAttachments.directResources, [ {
                key: 'fixture',
                resourceName: 'fixture'
            } ])
        ]);
        const result = await createTestEngine().execute(plan);
        return check.group([
            initialChecks,
            check.defined(result.perTest),
            check.equal(result.summary.failed, 1),
            check.partialDeepEqual(result.perTest, [ {
                outcome: {
                    kind: 'fail',
                    failures: [ {
                        kind: 'body-error',
                        error: { message: 'Property execution requires resolved collection policy.' }
                    } ]
                }
            } ])
        ]);
    }
});

const assertNestedPropertyDeclarations = defineCompositeAssertion({
    name: 'nested property declarations',
    assert(check, cases: readonly TestPlanCase[], body: EngineCaseBody) {
        return check.group([
            check.length(cases, 2),
            ...cases.map(function checkDeclaration({ testFamily, execution }) {
                if (execution.kind !== 'body') {
                    throw new Error('Expected an executable property declaration.');
                }
                return check.group([
                    check.equal(testFamily, 'property'),
                    check.equal(readTestBodyFamily(execution.body)?.definition, readTestBodyFamily(body)?.definition)
                ]);
            })
        ]);
    }
});

export const testNode = suite('property composition', [
    test('property profiles reject resource descriptors before acquisition', function (scope) {
        let acquisitions = 0;
        const resource = defineResource({
            name: 'fixture',
            scope: 'per-case',
            requirements: [],
            acquire() {
                acquisitions += 1;
                return { value: 1 };
            },
            dispose: null
        });
        const body = withProperties(withResource(resource, unexpectedBody));
        const plan = planFor(subjectTest('resource property', body));
        scope.assert.throws(function collectPropertyResource() {
            resolveTestPlanCollectionPolicy(plan, {
                testFamily: 'property',
                propertyPolicy: defaultPropertyPolicy,
                timeoutMilliseconds: 1000
            });
        }, { message: 'resource property: Run profile "property" cannot run test cases with resource descriptors.' });
        scope.assert.equal(acquisitions, 0);
        return scope.assert.collect();
    }),
    test('resource wrapper orders preserve declarations and prevent acquisition', async function (scope) {
        let acquisitions = 0;
        const resource = defineResource({
            name: 'fixture',
            scope: 'per-case',
            requirements: [],
            acquire() {
                acquisitions += 1;
                return { value: 1 };
            },
            dispose: null
        });
        const firstClass = property({
            title: 'resource declaration',
            generator: unexecutedGenerator<number>(),
            test: unexpectedBody
        });
        if (
            firstClass.execution.kind !== 'body' || firstClass.execution.bodyMode !== 'property' ||
            typeof firstClass.execution.body !== 'function'
        ) {
            throw new Error('Expected a property body.');
        }
        const bodies: readonly EngineCaseBody[] = [
            withResource(resource, withProperties(unexpectedBody)),
            withResource(resource, firstClass.execution.body),
            withProperties(withResource(resource, unexpectedBody))
        ];
        for (const body of bodies) {
            await scope.assert(assertUnavailableResourceProperty, body);
        }
        scope.assert.equal(acquisitions, 0);
        return scope.assert.collect();
    }),
    test('runtime wrappers and facade mapping preserve nested declarations', function (scope) {
        const runtime = defineRuntime({ name: 'local', dimensions: {}, resources: {}, requirements: [] });
        const nested = withProperties(unexpectedBody);
        const facade = createTestFacade({
            runtime,
            mapScope() {
                return { value: 1 };
            }
        });
        for (
            const node of [
                subjectTest('runtime outside', withRuntime(runtime, nested)),
                subjectTest('property outside', withProperties(withRuntime(runtime, unexpectedBody))),
                facade.test('facade property', nested)
            ]
        ) {
            const planned = planFor(node).cases[0];
            scope.assert.equal(planned.testFamily, 'property');
            scope.assert.equal(planned.resourceAttachments.runtimeGraphs[0]?.name, 'local');
        }
        return scope.assert.collect();
    }),
    test('tables and workloads resolve property identity from each final body', function (scope) {
        const body = withProperties(unexpectedBody);
        const nodes = [
            subjectTable({ title: 'property rows', cases: [ 1, 2 ], test: body }),
            createWorkloadTestCase({
                annotations: {},
                controls: {},
                definitionLocations: [ { kind: 'unknown' } ],
                title: 'property workloads',
                workloads: [
                    { id: { name: 'one', params: {} }, body },
                    { id: { name: 'two', params: {} }, body }
                ]
            })
        ];
        for (const node of nodes) {
            scope.assert(assertNestedPropertyDeclarations, planFor(node).cases, body);
        }
        return scope.assert.collect();
    }),
    test('table family stamps cannot conceal property bodies', function (scope) {
        const node = subjectTable({ title: 'conflict', cases: [ 1, 2 ], test: withProperties(unexpectedBody) });
        stampTestNodeFamily(node, 'microtest');
        scope.assert.throws(function () {
            return planFor(node);
        }, {
            message: 'Test body family "property" conflicts with test family "microtest".'
        });
        return scope.assert.collect();
    }),
    test('selection excludes unavailable property execution', async function (scope: TestScope) {
        const nested = subjectTest('excluded', withProperties(unexpectedBody));
        const ordinary = subjectTest('selected', function (inner) {
            inner.assert.equal(Object.hasOwn(inner, 'forall'), false);
            return inner.assert.collect();
        });
        const plan = planFor(subjectSuite('selected cases', [ nested, ordinary ]));
        const selected = plan.cases[1];
        scope.require.defined(selected);
        const result = await createTestEngine().execute({ ...plan, cases: [ selected ] });
        scope.assert.equal(result.summary.passed, 1);
        scope.assert.equal(result.summary.failed, 0);
        return scope.assert.collect();
    })
]);
