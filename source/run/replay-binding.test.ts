import { table, suite, test } from '@overkill-dev/test';

import type { TestPlan, TestPlanCase } from '../test-backbone/test-plan.ts';
import { suite as subjectSuite, test as subjectTest } from '../packages/test/test.entry-point.ts';
import { defaultRunEngine } from './default-run-engine.ts';
import { collectedRunPlanFromTestPlanCases } from './collected-run-plan.ts';
import { bindRecordedTestPlan } from './replay-binding.ts';

function sourcePlan(titles: readonly string[], observe: (title: string) => void): TestPlan {
    const testNode = subjectSuite(
        'retained suite',
        titles.map(function authoredCase(title) {
            return subjectTest(title, function (scope) {
                observe(title);
                scope.assert.true(true);
                return scope.assert.collect();
            });
        })
    );
    return defaultRunEngine.createTestPlanFromTestFiles({
        files: [ { file: 'case.test.ts', testNode } ],
        root: { title: 'project', annotations: {}, controls: {} }
    });
}
function ignoreCase(): void {
    return undefined;
}
type InvalidBinding = {
    readonly title: string;
    readonly change: (current: TestPlanCase) => TestPlanCase;
    readonly message: string;
};
const replacementRuntime = { name: 'replacement', bodyTarget: null, dimensions: {}, scenarios: {}, variantId: null };
function invalidBindings(): readonly InvalidBinding[] {
    return [
        {
            title: 'rejects an executable case replaced by a skip',
            change(current) {
                return { ...current, execution: { kind: 'skip', reason: 'changed' } };
            },
            message: 'Recorded executable case no longer has a body: retained'
        },
        {
            title: 'rejects a changed case family',
            change(current) {
                return { ...current, testFamily: 'integration' };
            },
            message: 'Recorded case family changed: retained'
        },
        {
            title: 'rejects changed resource descriptors',
            change(current) {
                return {
                    ...current,
                    resourceAttachments: {
                        ...current.resourceAttachments,
                        directResources: [ { key: 'replacement', resourceName: 'replacement' } ]
                    }
                };
            },
            message: 'Recorded resource or runtime descriptors changed: retained'
        },
        {
            title: 'rejects replacing work without runtime variants',
            change(current) {
                return { ...current, workId: { ...current.workId, runtimes: [ replacementRuntime ] } };
            },
            message: 'Recorded workload variant is unavailable.'
        },
        {
            title: 'rejects replacing the selected workload',
            change(current) {
                return { ...current, workId: { ...current.workId, workload: { name: 'replacement', params: {} } } };
            },
            message: 'Recorded workload variant is unavailable.'
        },
        {
            title: 'rejects a changed family for an unavailable variant',
            change(current) {
                return {
                    ...current,
                    testFamily: 'integration',
                    workId: { ...current.workId, runtimes: [ replacementRuntime ] }
                };
            },
            message: 'Recorded case family changed.'
        }
    ];
}
export const testNode = suite('saved case binding', [
    table({
        title: 'rejects invalid replay bindings',
        cases: invalidBindings(),
        caseTitle(entry) {
            return entry.title;
        },
        test(scope) {
            const entry = scope.parameters;

            const original = sourcePlan([ 'retained' ], ignoreCase);
            const saved = collectedRunPlanFromTestPlanCases(original, original.cases);
            const current: TestPlan = { ...original, discoveredCases: [ entry.change(original.cases[0]) ] };
            scope.assert.throws(function rejectChangedCase() {
                bindRecordedTestPlan(current, saved);
            }, { message: entry.message });
            return scope.assert.collect();
        }
    }),
    test('restores a saved skip without invoking the current body', async function (scope) {
        const original = sourcePlan([ 'retained' ], ignoreCase);
        const saved = collectedRunPlanFromTestPlanCases(original, [ {
            ...original.cases[0],
            execution: { kind: 'skip', reason: 'saved skip' }
        } ]);
        const observed: string[] = [];
        const current = sourcePlan([ 'retained' ], function observedBody(title) {
            observed.push(title);
        });
        const result = await defaultRunEngine.execute(bindRecordedTestPlan(current, saved));
        scope.assert.deepEqual(observed, []);
        scope.assert.equal(result.summary.skipped, 1);
        scope.assert.deepEqual<unknown, unknown>(result.perTest[0]?.outcome, { kind: 'skip', reason: 'saved skip' });
        return scope.assert.collect();
    }),
    test(
        'binds current bodies in saved order without admitting extra cases',
        async function (scope) {
            const original = sourcePlan([ 'second', 'first' ], ignoreCase);
            const selected = original.cases[0];
            const saved = collectedRunPlanFromTestPlanCases(original, [ selected ]);
            const observed: string[] = [];
            const current = sourcePlan([ 'extra', 'second', 'first' ], function observe(title) {
                observed.push(title);
            });
            const result = await defaultRunEngine.execute(bindRecordedTestPlan(current, saved));
            scope.assert.deepEqual(observed, [ 'second' ]);
            scope.assert.equal(result.summary.defined, original.defined);
            scope.assert.equal(result.summary.passed, 1);
            return scope.assert.collect();
        }
    ),
    test(
        'reports unavailable runtime variants without running a substitute body',
        async function (scope) {
            const original = sourcePlan([ 'variant' ], ignoreCase);
            const first = original.cases[0];
            const runtimeCase = {
                ...first,
                workId: {
                    ...first.workId,
                    runtimes: [ {
                        name: 'unavailable',
                        bodyTarget: null,
                        dimensions: {},
                        scenarios: {},
                        variantId: null
                    } ]
                }
            };
            const saved = collectedRunPlanFromTestPlanCases({
                ...original,
                cases: [ runtimeCase ],
                discoveredCases: [ runtimeCase ]
            }, [ runtimeCase ]);
            const result = await defaultRunEngine.execute(bindRecordedTestPlan(original, saved));
            scope.assert.equal(result.summary.inconclusive, 1);
            scope.assert.equal(result.summary.passed, 0);
            scope.assert.deepEqual<unknown, unknown>(result.perTest[0]?.outcome, {
                kind: 'inconclusive',
                reason: 'Recorded runtime is unavailable: ' +
                    '[{"name":"unavailable","bodyTarget":null,"dimensions":{},"scenarios":{},"variantId":null}]'
            });
            return scope.assert.collect();
        }
    ),
    test('rejects missing and ambiguous case identities', function (scope) {
        const original = sourcePlan([ 'retained' ], ignoreCase);
        const saved = collectedRunPlanFromTestPlanCases(original, original.cases);
        scope.assert.throws(function missing() {
            bindRecordedTestPlan(sourcePlan([ 'renamed' ], ignoreCase), saved);
        }, {
            message:
                'Recorded case is unavailable: {"file":"case.test.ts","params":null,"suite":["retained suite"],"title":"retained"}'
        });
        scope.assert.throws(function ambiguous() {
            bindRecordedTestPlan({ ...original, discoveredCases: [ original.cases[0], original.cases[0] ] }, saved);
        }, {
            message:
                'Recorded case is ambiguous: {"case":{"file":"case.test.ts","params":null,"suite":["retained suite"],"title":"retained"},"familyVariant":null,"runtimes":[],"workload":null}'
        });
        return scope.assert.collect();
    })
]);
