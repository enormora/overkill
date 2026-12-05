import type { IsEqual } from 'type-fest';
import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import type {
    Suite,
    Table,
    TestAnnotationsInput,
    TestBody,
    TestCase,
    TestControlsInput,
    TestNode,
    TestScope
} from '../engine/engine.entry-point.ts';
import { type IsAssignable, isEqualTo } from '../../test-support/type-relations.ts';
import {
    type AuthoringAnnotations,
    type AuthoringControls,
    createTestFacade,
    defineMacro,
    defineParameterizedTestBody,
    type ParameterizedTestScope,
    runIfMain,
    skippedTest,
    table,
    type TableDefinition,
    type TableTestBody,
    type TestFacade,
    suite as suiteUnderTest,
    test as testUnderTest
} from './test.entry-point.ts';

declare const body: TestBody;
declare const annotations: AuthoringAnnotations;
declare const authoringControls: AuthoringControls;
declare const engineControls: TestControlsInput;
declare const dynamicScopeMap: Readonly<Record<string, unknown>>;
declare const node: TestNode;
declare const tableBody: TableTestBody<{ readonly value: number; }>;

declare const createTestFacadeUnderTest: typeof createTestFacade;

export const testNode = suite('Test authoring and facade contracts', [
    suite('Reusable bodies and facade nodes', [
        test('defines reusable source-aware macros and parameterized bodies', function (scope) {
            const macro = defineMacro(function reusableCase(title: string, value: number) {
                scope.assert(types.equal<typeof title, string>());
                scope.assert(types.equal<typeof value, number>());

                return testUnderTest(title, body);
            });
            const parameterizedBody = defineParameterizedTestBody<{ readonly value: number; }>(function bodyForData(
                callbackScope,
                data
            ) {
                scope.assert(types.equal<IsEqual<typeof callbackScope, TestScope>, true>());
                scope.assert(types.equal<typeof data.value, number>());

                return callbackScope.assert.collect();
            });

            const inferredResult = isEqualTo<TestCase>()(macro('value case', 1));
            scope.assert(types.equal<typeof inferredResult, true>());
            const inferredResult2 = isEqualTo<TestBody>()(parameterizedBody({ value: 1 }));
            scope.assert(types.equal<typeof inferredResult2, true>());
            return scope.assert.collect();
        }),
        test('creates neutral test facade nodes', function (scope) {
            const facade = createTestFacade({
                controls: authoringControls
            });

            scope.assert(types.equal<IsEqual<typeof facade, TestFacade>, true>());
            const comparisons = {
                skippedTest: isEqualTo<TestCase>()(facade.skippedTest('skips', 'unsupported platform')),
                skippedTest2: isEqualTo<TestCase>()(facade.skippedTest({
                    controls: { capture: 'live' },
                    reason: 'unsupported platform',
                    title: 'skips'
                })),
                test: isEqualTo<TestCase>()(facade.test('passes', body)),
                test2: isEqualTo<TestCase>()(
                    facade.test({ body, controls: { capture: 'live' }, title: 'passes' })
                ),
                suite: isEqualTo<Suite>()(facade.suite('group', [ node ])),
                suite2: isEqualTo<Suite>()(
                    facade.suite({ children: [ node ], controls: { capture: 'buffered' }, title: 'group' })
                ),
                table: isEqualTo<Table>()(facade.table({
                    cases: [ { value: 1 } ],
                    controls: { capture: 'live' },
                    test: tableBody,
                    title: 'rows'
                }))
            } as const;
            scope.assert(types.equal<typeof comparisons, {
                readonly skippedTest: true;
                readonly skippedTest2: true;
                readonly test: true;
                readonly test2: true;
                readonly suite: true;
                readonly suite2: true;
                readonly table: true;
            }>());
            return scope.assert.collect();
        }),
        test('creates neutral facade macro forms', function (scope) {
            const facade = createTestFacade({
                annotations
            });
            const macro = facade.defineMacro(function reusableCase(title: string) {
                return facade.test(title, body);
            });
            const parameterizedBody = facade.defineParameterizedTestBody<{ readonly value: number; }>(
                function bodyForData(
                    callbackScope,
                    data
                ) {
                    scope.assert(types.equal<IsEqual<typeof callbackScope, TestScope>, true>());
                    scope.assert(types.equal<typeof data.value, number>());

                    return callbackScope.assert.collect();
                }
            );

            const inferredResult10 = isEqualTo<TestCase>()(macro('value case'));
            scope.assert(types.equal<typeof inferredResult10, true>());
            const inferredResult11 = isEqualTo<TestBody>()(parameterizedBody({ value: 1 }));
            scope.assert(types.equal<typeof inferredResult11, true>());
            return scope.assert.collect();
        }),
        test('keeps neutral facades narrow', function (scope) {
            const facade = createTestFacade({
                annotations
            });

            scope.assert(types.lacksKey<typeof facade, 'doubleUsage'>());
            scope.assert(types.lacksKey<typeof facade, 'testDouble'>());
            scope.assert(types.lacksKey<typeof facade, 'defineHarness'>());
            scope.assert(types.lacksKey<typeof facade, 'defineCompositeAssertion'>());
            return scope.assert.collect();
        }),
        suite('guards facade scope mapping against core scope keys', [
            test('preserves explicit mapped scopes', function (scope) {
                const assertScopeOptions = {
                    mapScope(callbackScope: TestScope) {
                        return { assert: callbackScope.assert };
                    }
                };
                scope.assert(types.rejectsCall('no-matching-overload'), function () {
                    return createTestFacade(assertScopeOptions);
                });
                const collectScopeOptions = {
                    mapScope() {
                        return { collect: true };
                    }
                };
                scope.assert(types.rejectsCall('no-matching-overload'), function () {
                    return createTestFacade(collectScopeOptions);
                });
                const parametersScopeOptions = {
                    mapScope() {
                        return { parameters: { value: 1 } };
                    }
                };
                scope.assert(types.rejectsCall('no-matching-overload'), function () {
                    return createTestFacade(parametersScopeOptions);
                });
                return scope.assert.collect();
            }),
            test('rejects shadowing core scope keys', function (scope) {
                const resourcesScopeOptions = {
                    mapScope() {
                        return { resources: {} };
                    }
                };
                scope.assert(types.rejectsCall('no-matching-overload'), function () {
                    return createTestFacade(resourcesScopeOptions);
                });
                const runtimesScopeOptions = {
                    mapScope() {
                        return { runtimes: {} };
                    }
                };
                scope.assert(types.rejectsCall('no-matching-overload'), function () {
                    return createTestFacade(runtimesScopeOptions);
                });
                scope.assert(types.acceptsCall, function () {
                    return createTestFacadeUnderTest({
                        mapScope() {
                            return dynamicScopeMap;
                        }
                    });
                });
                return scope.assert.collect();
            })
        ]),
        suite('creates test, suite, and table nodes from default root authoring forms', [
            test('exposes default test and suite forms', function (scope) {
                const comparisons2 = {
                    test: isEqualTo<TestCase>()(testUnderTest('passes', body)),
                    test2: isEqualTo<TestCase>()(
                        testUnderTest({ annotations, body, controls: authoringControls, title: 'passes' })
                    ),
                    skippedTest: isEqualTo<TestCase>()(skippedTest('skips', 'unsupported platform')),
                    skippedTest2: isEqualTo<TestCase>()(skippedTest({
                        annotations,
                        controls: authoringControls,
                        reason: 'unsupported platform',
                        title: 'skips'
                    })),
                    suite: isEqualTo<Suite>()(suiteUnderTest('group', [ node ]))
                } as const;
                scope.assert(types.equal<typeof comparisons2, {
                    readonly test: true;
                    readonly test2: true;
                    readonly skippedTest: true;
                    readonly skippedTest2: true;
                    readonly suite: true;
                }>());
                return scope.assert.collect();
            }),
            test('exposes default table forms', function (scope) {
                const inferredResult21 = isEqualTo<Suite>()(
                    suiteUnderTest({ annotations, children: [ node ], controls: authoringControls, title: 'group' })
                );
                scope.assert(types.equal<typeof inferredResult21, true>());
                const authoredTable = table({
                    annotations,
                    cases: [ { value: 1 } ],
                    caseTitle(parameters, index) {
                        scope.assert(types.equal<typeof parameters.value, number>());
                        scope.assert(types.equal<typeof index, number>());

                        return String(parameters.value);
                    },
                    controls: authoringControls,
                    test: tableBody,
                    title: 'rows'
                });
                scope.assert(types.equal<IsEqual<typeof authoredTable, Table>, true>());
                scope.assert(types.equal<
                    [{
                        readonly cases: readonly [{ readonly value: number; }, { readonly value: number; }];
                        readonly test: TableTestBody<{ readonly value: number; }>;
                        readonly title: string;
                    }] extends [TableDefinition<{ readonly value: number; }>] ? true : false,
                    true
                >());
                scope.assert(
                    types.equal<
                        [ParameterizedTestScope<{ readonly value: number; }>] extends [TestScope] ? true : false,
                        true
                    >()
                );
                return scope.assert.collect();
            })
        ]),
        test('rejects unstaged root authoring forms', function (scope) {
            scope.assert(types.rejectsCall('argument-count'), function () {
                return testUnderTest('passes', annotations, body);
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return testUnderTest({ body, name: 'passes' });
            });
            scope.assert(
                types.rejectsCall('argument-count'),
                function () {
                    return skippedTest('skips', annotations, 'unsupported platform');
                }
            );
            scope.assert(
                types.rejectsCall('argument-type'),
                function () {
                    return skippedTest({ name: 'skips', reason: 'unsupported platform' });
                }
            );
            scope.assert(types.rejectsCall('argument-count'), function () {
                return suiteUnderTest('group', annotations, [ node ]);
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return suiteUnderTest({ children: [ node ], name: 'group' });
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return suiteUnderTest('group', [ {
                    annotations: {},
                    controls: {},
                    kind: 'test',
                    title: 'plain'
                } ]);
            });
            scope.assert(
                types.rejectsCall('argument-type'),
                function () {
                    return table({ cases: [ { value: 1 } ], name: 'rows', test: tableBody });
                }
            );
            return scope.assert.collect();
        }),
        test('defines narrow high-level authoring test data', function (scope) {
            scope.assert(types.equal<
                IsEqual<AuthoringAnnotations, {
                    readonly ownership?: readonly string[];
                    readonly tags?: readonly string[];
                }>,
                true
            >());
            scope.assert(types.equal<IsAssignable<AuthoringAnnotations, TestAnnotationsInput>, true>());
            scope.assert(types.equal<
                IsEqual<AuthoringControls, {
                    readonly capture?: 'buffered' | 'live';
                    readonly duplicateExecution?: 'forbidden' | 'idempotent';
                    readonly timeoutMilliseconds?: number;
                }>,
                true
            >());
            scope.assert(types.equal<IsAssignable<AuthoringControls, TestControlsInput>, true>());
            return scope.assert.collect();
        }),
        test('rejects removed high-level authoring metadata', function (scope) {
            scope.assert(types.rejectsCall('no-matching-overload'), function () {
                return createTestFacade({ metadata: annotations });
            });
            scope.assert(types.rejectsCall('no-matching-overload'), function () {
                return createTestFacade({
                    testFamily: 'microtest'
                });
            });
            scope.assert(
                types.rejectsCall('argument-type'),
                function () {
                    return testUnderTest({ body, metadata: { kind: 'microtest' }, title: 'passes' });
                }
            );
            scope.assert(types.rejectsCall('argument-type'), function () {
                return suiteUnderTest({
                    children: [ node ],
                    metadata: { ownership: [ '@runtime' ] },
                    title: 'group'
                });
            });
            scope.assert(types.acceptsCall, function () {
                return table({
                    cases: [ { value: 1 } ],
                    controls: { capture: 'live' },
                    test: tableBody,
                    title: 'rows'
                });
            });
            scope.assert(types.acceptsCall, async function () {
                return runIfMain(import.meta, node, {
                    root: {
                        controls: engineControls,
                        title: 'root'
                    }
                });
            });
            return scope.assert.collect();
        })
    ])
]);
