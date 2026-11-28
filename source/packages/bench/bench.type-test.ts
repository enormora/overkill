import type { IsEqual } from 'type-fest';
import { suite, test } from '../test/test.entry-point.ts';
import { types } from '../type-test/type-test.entry-point.ts';
import type * as ordinary from '../test/test.entry-point.ts';
import * as standard from '../test/bench.entry-point.ts';
import { isEqualTo } from '../../test-support/type-relations.ts';
import * as bench from './bench.entry-point.ts';

const parameterValue = 3;
declare const referencedBody: ordinary.BodyReference;

type TestCallSignatures = {
    (
        ...input: readonly [definition: {
            readonly annotations?: bench.AuthoringAnnotations;
            readonly body: bench.TestBody | ordinary.BodyReference;
            readonly controls?: bench.AuthoringControls;
            readonly title: string;
        }]
    ): bench.TestCase;
    (...input: readonly [title: string, body: bench.TestBody | ordinary.BodyReference]): bench.TestCase;
};
type SkippedTestCallSignatures = {
    (
        ...input: readonly [definition: {
            readonly annotations?: bench.AuthoringAnnotations;
            readonly controls?: bench.AuthoringControls;
            readonly reason: string;
            readonly title: string;
        }]
    ): bench.TestCase;
    (...input: readonly [title: string, reason: string]): bench.TestCase;
};
type SuiteCallSignatures = {
    (
        ...input: readonly [definition: {
            readonly annotations?: bench.AuthoringAnnotations;
            readonly children: readonly bench.TestNode[];
            readonly controls?: bench.AuthoringControls;
            readonly title: string;
        }]
    ): bench.Suite;
    (...input: readonly [title: string, children: readonly bench.TestNode[]]): bench.Suite;
};

export const testNode = suite('Benchmark authoring and workload contracts', [
    suite('Benchmark suites, cases, and workloads', [
        test('exports explicit GC request and resolved policy types through both bench surfaces', function (scope) {
            scope.assert(
                types.equal<
                    bench.BenchmarkLifecyclePolicy['garbageCollection'],
                    'after-sample' | 'off' | 'profile-default'
                >()
            );
            scope.assert(
                types.equal<bench.ResolvedBenchmarkLifecyclePolicy['garbageCollection'], 'after-sample' | 'off'>()
            );
            scope.assert(
                types.equal<
                    IsEqual<standard.BenchmarkGarbageCollectionRequest, bench.BenchmarkGarbageCollectionRequest>,
                    true
                >()
            );
            scope.assert(
                types.equal<
                    IsEqual<standard.BenchmarkGarbageCollectionResult, bench.BenchmarkGarbageCollectionResult>,
                    true
                >()
            );
            return scope.assert.collect();
        }),
        test('preserves object and positional overloads', function (scope) {
            scope.assert(types.equal<IsEqual<typeof bench.test, TestCallSignatures>, true>());
            scope.assert(types.acceptsCall, function () {
                return bench.test('referenced', referencedBody);
            });
            scope.assert(types.acceptsCall, function () {
                return bench.test({ title: 'referenced', body: referencedBody });
            });
            scope.assert(types.equal<IsEqual<typeof bench.skippedTest, SkippedTestCallSignatures>, true>());
            scope.assert(types.equal<IsEqual<typeof bench.suite, SuiteCallSignatures>, true>());
            return scope.assert.collect();
        }),
        test('preserves ordinary authoring signatures and public types', function (scope) {
            scope.assert(types.equal<IsEqual<typeof bench.test, typeof ordinary.test>, true>());
            scope.assert(types.equal<IsEqual<typeof bench.skippedTest, typeof ordinary.skippedTest>, true>());
            scope.assert(types.equal<IsEqual<typeof bench.suite, typeof ordinary.suite>, true>());
            scope.assert(types.equal<IsEqual<typeof bench.table, typeof ordinary.table>, true>());
            scope.assert(types.equal<IsEqual<typeof bench.defineMacro, typeof ordinary.defineMacro>, true>());
            scope.assert(
                types.equal<
                    IsEqual<typeof bench.defineParameterizedTestBody, typeof ordinary.defineParameterizedTestBody>,
                    true
                >()
            );
            return scope.assert.collect();
        }),
        test('preserves annotation and table types', function (scope) {
            scope.assert(types.equal<IsEqual<bench.AuthoringAnnotations, ordinary.AuthoringAnnotations>, true>());
            scope.assert(types.equal<IsEqual<bench.AuthoringControls, ordinary.AuthoringControls>, true>());
            scope.assert(
                types.equal<
                    IsEqual<bench.ParameterizedTestScope<string>, ordinary.ParameterizedTestScope<string>>,
                    true
                >()
            );
            scope.assert(types.equal<IsEqual<bench.TableDefinition<string>, ordinary.TableDefinition<string>>, true>());
            scope.assert(types.equal<IsEqual<bench.TableTestBody<string>, ordinary.TableTestBody<string>>, true>());
            return scope.assert.collect();
        }),
        test('infers parameterized bodies and macro return types', function (scope) {
            const body = bench.defineParameterizedTestBody(function (callbackScope, value: number) {
                scope.assert(types.equal<IsEqual<typeof callbackScope, bench.TestScope>, true>());
                callbackScope.assert.equal(value, parameterValue);
                return callbackScope.assert.collect();
            });
            const child = bench.test('value', body(parameterValue));
            const macro = bench.defineMacro(function (title: string) {
                return bench.suite(title, [ child ]);
            });

            scope.assert(types.equal<IsEqual<typeof child, bench.TestCase>, true>());
            const inferredResult = isEqualTo<bench.Suite>()(macro('suite'));
            scope.assert(types.equal<typeof inferredResult, true>());
            scope.assert(types.rejectsCall('argument-type'), function () {
                return body('invalid');
            });
            const comparisons = {
                test: isEqualTo<bench.TestCase>()(
                    bench.test({ body: body(parameterValue), title: 'object form' })
                ),
                suite: isEqualTo<bench.Suite>()(
                    bench.suite({ children: [ child ], title: 'object form' })
                ),
                skippedTest: isEqualTo<bench.TestCase>()(bench.skippedTest('skip', 'unavailable'))
            } as const;
            scope.assert(types.equal<typeof comparisons, {
                readonly test: true;
                readonly suite: true;
                readonly skippedTest: true;
            }>());
            return scope.assert.collect();
        }),
        test('infers table parameters and preserves core node types', function (scope) {
            const rows = [ { value: parameterValue } ];
            scope.assert(types.equal<IsEqual<bench.TestNode, ordinary.TestNode>, true>());
            scope.assert(types.equal<IsEqual<bench.TestScope, ordinary.TestScope>, true>());
            scope.assert(types.equal<IsEqual<bench.TestScopeAssertContext, ordinary.TestScopeAssertContext>, true>());
            const authoredTable = bench.table({
                cases: rows,
                test(callbackScope) {
                    scope.assert(types.equal<IsEqual<typeof callbackScope.parameters, typeof rows[number]>, true>());
                    callbackScope.assert.equal(callbackScope.parameters.value, parameterValue);
                    return callbackScope.assert.collect();
                },
                title: 'rows'
            });
            scope.assert(types.equal<IsEqual<typeof authoredTable, bench.Table>, true>());
            scope.assert(types.equal<IsEqual<bench.TestBody, ordinary.TestBody>, true>());
            return scope.assert.collect();
        })
    ]),
    suite('Benchmark authoring through the test facade', [
        test('preserves leaf signatures, annotations, and table types', function (scope) {
            scope.assert(types.equal<IsEqual<typeof standard, typeof bench>, true>());
            scope.assert(types.equal<IsEqual<standard.AuthoringAnnotations, bench.AuthoringAnnotations>, true>());
            scope.assert(types.equal<IsEqual<standard.AuthoringControls, bench.AuthoringControls>, true>());
            scope.assert(
                types.equal<
                    IsEqual<standard.ParameterizedTestScope<string>, bench.ParameterizedTestScope<string>>,
                    true
                >()
            );
            scope.assert(types.equal<IsEqual<standard.TableDefinition<string>, bench.TableDefinition<string>>, true>());
            scope.assert(types.equal<IsEqual<standard.TableTestBody<string>, bench.TableTestBody<string>>, true>());
            return scope.assert.collect();
        }),
        test('preserves engine node and scope types', function (scope) {
            scope.assert(types.equal<IsEqual<standard.Suite, bench.Suite>, true>());
            scope.assert(types.equal<IsEqual<standard.Table, bench.Table>, true>());
            scope.assert(types.equal<IsEqual<standard.TestBody, bench.TestBody>, true>());
            scope.assert(types.equal<IsEqual<standard.TestCase, bench.TestCase>, true>());
            scope.assert(types.equal<IsEqual<standard.TestNode, bench.TestNode>, true>());
            scope.assert(types.equal<IsEqual<standard.TestScope, bench.TestScope>, true>());
            scope.assert(types.equal<IsEqual<standard.TestScopeAssertContext, bench.TestScopeAssertContext>, true>());
            return scope.assert.collect();
        }),
        test('infers table rows and parameterized bodies through the standard subpath', function (scope) {
            const authoredTable2 = standard.table({
                cases: [ { value: parameterValue } ],
                test(callbackScope) {
                    scope.assert(types.equal<typeof callbackScope.parameters.value, number>());
                    callbackScope.assert.greaterThan(callbackScope.parameters.value, 0);
                    return callbackScope.assert.collect();
                },
                title: 'rows'
            });
            scope.assert(types.equal<IsEqual<typeof authoredTable2, standard.Table>, true>());
            const body = standard.defineParameterizedTestBody<number>(function (callbackScope, value) {
                callbackScope.assert.equal(value, parameterValue);
                return callbackScope.assert.collect();
            });

            scope.assert(types.rejectsCall('argument-type'), function () {
                return body('invalid');
            });
            const inferredResult8 = isEqualTo<standard.TestCase>()(
                standard.test('parameterized', body(parameterValue))
            );
            scope.assert(types.equal<typeof inferredResult8, true>());
            return scope.assert.collect();
        })
    ]),
    suite('workload types', [
        suite('preserves named JSON inputs and deep immutability', [
            test('preserves literal JSON inputs', function (scope) {
                const packages = 5;
                const firstValue = 1;
                const secondValue = 2;
                const small = bench.workload('small', { packages, nested: { values: [ firstValue, secondValue ] } });
                scope.assert(types.equal<typeof small.name, 'small'>());
                scope.assert(types.equal<IsEqual<typeof small.parameters.packages, typeof packages>, true>());
                scope.assert(
                    types.equal<
                        IsEqual<
                            typeof small.parameters.nested.values,
                            readonly [typeof firstValue, typeof secondValue]
                        >,
                        true
                    >()
                );
                return scope.assert.collect();
            }),
            test('makes mutable JSON inputs readonly', function (scope) {
                const firstValue = 1;
                const secondValue = 2;
                const mutable = { nested: { values: [ firstValue, secondValue ] } };
                const snapshot = standard.workload('mutable', mutable);
                scope.assert(types.equal<IsEqual<typeof snapshot.parameters.nested.values, readonly number[]>, true>());
                return scope.assert.collect();
            })
        ]),
        test('rejects non-JSON input types and non-string names', function (scope) {
            const invalidName = 42;
            function workloadCallback(): number {
                return 1;
            }
            scope.assert(types.rejectsCall('argument-type'), function () {
                return bench.workload('bad', { callback: workloadCallback });
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return bench.workload('bad', []);
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return bench.workload(invalidName, {});
            });
            return scope.assert.collect();
        })
    ])
]);
