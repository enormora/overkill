import type { IsEqual } from 'type-fest';
import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import type {
    test as ordinaryTest,
    skippedTest,
    suite as ordinarySuite,
    table,
    defineMacro,
    defineParameterizedTestBody,
    BodyReference,
    AuthoringAnnotations,
    AuthoringControls,
    ParameterizedTestScope,
    TableDefinition,
    TableTestBody,
    TestNode,
    TestScope,
    TestScopeAssertContext,
    TestBody
} from '../test/test.entry-point.ts';
import { isEqualTo } from '../../test-support/type-relations.ts';
import {
    type AuthoringAnnotations as standardAuthoringAnnotations,
    type AuthoringControls as standardAuthoringControls,
    type ParameterizedTestScope as standardParameterizedTestScope,
    type TableDefinition as standardTableDefinition,
    type TableTestBody as standardTableTestBody,
    type Suite,
    type Table,
    type TestCase,
    type TestNode as standardTestNode,
    type TestBody as standardTestBody,
    type TestScope as standardTestScope,
    type TestScopeAssertContext as standardTestScopeAssertContext,
    type BenchmarkGarbageCollectionRequest,
    type BenchmarkGarbageCollectionResult,
    table as standardTable,
    defineParameterizedTestBody as standardDefineParameterizedTestBody,
    test as standardTest,
    workload
} from '../test/bench.entry-point.ts';
import {
    type AuthoringAnnotations as benchAuthoringAnnotations,
    type AuthoringControls as benchAuthoringControls,
    type ParameterizedTestScope as benchParameterizedTestScope,
    type TableDefinition as benchTableDefinition,
    type TableTestBody as benchTableTestBody,
    type TestCase as benchTestCase,
    type TestNode as benchTestNode,
    type Suite as benchSuite,
    type Table as benchTable2,
    type TestBody as benchTestBody,
    type TestScope as benchTestScope,
    type TestScopeAssertContext as benchTestScopeAssertContext,
    type BenchmarkLifecyclePolicy,
    type ResolvedBenchmarkLifecyclePolicy,
    type BenchmarkGarbageCollectionRequest as benchBenchmarkGarbageCollectionRequest,
    type BenchmarkGarbageCollectionResult as benchBenchmarkGarbageCollectionResult,
    test as benchTest,
    skippedTest as benchSkippedTest,
    suite as benchSuite2,
    table as benchTable,
    defineMacro as benchDefineMacro,
    defineParameterizedTestBody as benchDefineParameterizedTestBody,
    workload as benchWorkload
} from './bench.entry-point.ts';

const parameterValue = 3;
declare const referencedBody: BodyReference;

type TestCallSignatures = {
    (
        ...input: readonly [definition: {
            readonly annotations?: benchAuthoringAnnotations;
            readonly body: benchTestBody | BodyReference;
            readonly controls?: benchAuthoringControls;
            readonly title: string;
        }]
    ): benchTestCase;
    (...input: readonly [title: string, body: benchTestBody | BodyReference]): benchTestCase;
};
type SkippedTestCallSignatures = {
    (
        ...input: readonly [definition: {
            readonly annotations?: benchAuthoringAnnotations;
            readonly controls?: benchAuthoringControls;
            readonly reason: string;
            readonly title: string;
        }]
    ): benchTestCase;
    (...input: readonly [title: string, reason: string]): benchTestCase;
};
type SuiteCallSignatures = {
    (
        ...input: readonly [definition: {
            readonly annotations?: benchAuthoringAnnotations;
            readonly children: readonly benchTestNode[];
            readonly controls?: benchAuthoringControls;
            readonly title: string;
        }]
    ): benchSuite;
    (...input: readonly [title: string, children: readonly benchTestNode[]]): benchSuite;
};

const preservesNamedJSONInputsDeepSuite = suite('preserves named JSON inputs and deep immutability', [
    test('preserves literal JSON inputs', function (scope) {
        const packages = 5;
        const firstValue = 1;
        const secondValue = 2;
        const small = benchWorkload('small', { packages, nested: { values: [ firstValue, secondValue ] } });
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
        const snapshot = workload('mutable', mutable);
        scope.assert(types.equal<IsEqual<typeof snapshot.parameters.nested.values, readonly number[]>, true>());
        return scope.assert.collect();
    })
]);

function workloadCallback(): number {
    return 1;
}

export const testNode = suite('Benchmark authoring and workload contracts', [
    suite('Benchmark suites, cases, and workloads', [
        test('exports explicit GC request and resolved policy types through both bench surfaces', function (scope) {
            scope.assert(
                types.equal<
                    BenchmarkLifecyclePolicy['garbageCollection'],
                    'after-sample' | 'off' | 'profile-default'
                >()
            );
            scope.assert(
                types.equal<ResolvedBenchmarkLifecyclePolicy['garbageCollection'], 'after-sample' | 'off'>()
            );
            scope.assert(
                types.equal<
                    IsEqual<BenchmarkGarbageCollectionRequest, benchBenchmarkGarbageCollectionRequest>,
                    true
                >()
            );
            scope.assert(
                types.equal<
                    IsEqual<BenchmarkGarbageCollectionResult, benchBenchmarkGarbageCollectionResult>,
                    true
                >()
            );
            return scope.assert.collect();
        }),
        test('preserves object and positional overloads', function (scope) {
            scope.assert(types.equal<IsEqual<typeof benchTest, TestCallSignatures>, true>());
            scope.assert(types.acceptsCall, function () {
                return benchTest('referenced', referencedBody);
            });
            scope.assert(types.acceptsCall, function () {
                return benchTest({ title: 'referenced', body: referencedBody });
            });
            scope.assert(types.equal<IsEqual<typeof benchSkippedTest, SkippedTestCallSignatures>, true>());
            scope.assert(types.equal<IsEqual<typeof benchSuite2, SuiteCallSignatures>, true>());
            return scope.assert.collect();
        }),
        test('preserves ordinary authoring signatures and public types', function (scope) {
            scope.assert(types.equal<IsEqual<typeof benchTest, typeof ordinaryTest>, true>());
            scope.assert(types.equal<IsEqual<typeof benchSkippedTest, typeof skippedTest>, true>());
            scope.assert(types.equal<IsEqual<typeof benchSuite2, typeof ordinarySuite>, true>());
            scope.assert(types.equal<IsEqual<typeof benchTable, typeof table>, true>());
            scope.assert(types.equal<IsEqual<typeof benchDefineMacro, typeof defineMacro>, true>());
            scope.assert(
                types.equal<
                    IsEqual<typeof benchDefineParameterizedTestBody, typeof defineParameterizedTestBody>,
                    true
                >()
            );
            return scope.assert.collect();
        }),
        test('preserves annotation and table types', function (scope) {
            scope.assert(types.equal<IsEqual<benchAuthoringAnnotations, AuthoringAnnotations>, true>());
            scope.assert(types.equal<IsEqual<benchAuthoringControls, AuthoringControls>, true>());
            scope.assert(
                types.equal<
                    IsEqual<benchParameterizedTestScope<string>, ParameterizedTestScope<string>>,
                    true
                >()
            );
            scope.assert(types.equal<IsEqual<benchTableDefinition<string>, TableDefinition<string>>, true>());
            scope.assert(types.equal<IsEqual<benchTableTestBody<string>, TableTestBody<string>>, true>());
            return scope.assert.collect();
        }),
        test('infers parameterized bodies and macro return types', function (scope) {
            const body = benchDefineParameterizedTestBody(function (callbackScope, value: number) {
                scope.assert(types.equal<IsEqual<typeof callbackScope, benchTestScope>, true>());
                callbackScope.assert.equal(value, parameterValue);
                return callbackScope.assert.collect();
            });
            const child = benchTest('value', body(parameterValue));
            const macro = benchDefineMacro(function (title: string) {
                return benchSuite2(title, [ child ]);
            });

            scope.assert(types.equal<IsEqual<typeof child, benchTestCase>, true>());
            const inferredResult = isEqualTo<benchSuite>()(macro('suite'));
            scope.assert(types.equal<typeof inferredResult, true>());
            scope.assert(types.rejectsCall('argument-type'), function () {
                return body('invalid');
            });
            const comparisons = {
                test: isEqualTo<benchTestCase>()(
                    benchTest({ body: body(parameterValue), title: 'object form' })
                ),
                suite: isEqualTo<benchSuite>()(
                    benchSuite2({ children: [ child ], title: 'object form' })
                ),
                skippedTest: isEqualTo<benchTestCase>()(benchSkippedTest('skip', 'unavailable'))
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
            scope.assert(types.equal<IsEqual<benchTestNode, TestNode>, true>());
            scope.assert(types.equal<IsEqual<benchTestScope, TestScope>, true>());
            scope.assert(types.equal<IsEqual<benchTestScopeAssertContext, TestScopeAssertContext>, true>());
            const authoredTable = benchTable({
                cases: rows,
                test(callbackScope) {
                    scope.assert(types.equal<IsEqual<typeof callbackScope.parameters, typeof rows[number]>, true>());
                    callbackScope.assert.equal(callbackScope.parameters.value, parameterValue);
                    return callbackScope.assert.collect();
                },
                title: 'rows'
            });
            scope.assert(types.equal<IsEqual<typeof authoredTable, benchTable2>, true>());
            scope.assert(types.equal<IsEqual<benchTestBody, TestBody>, true>());
            return scope.assert.collect();
        })
    ]),
    suite('Benchmark authoring through the test facade', [
        test('preserves leaf signatures, annotations, and table types', function (scope) {
            scope.assert(
                types.equal<
                    IsEqual<typeof import('../test/bench.entry-point.ts'), typeof import('./bench.entry-point.ts')>,
                    true
                >()
            );
            scope.assert(types.equal<IsEqual<standardAuthoringAnnotations, benchAuthoringAnnotations>, true>());
            scope.assert(types.equal<IsEqual<standardAuthoringControls, benchAuthoringControls>, true>());
            scope.assert(
                types.equal<
                    IsEqual<standardParameterizedTestScope<string>, benchParameterizedTestScope<string>>,
                    true
                >()
            );
            scope.assert(types.equal<IsEqual<standardTableDefinition<string>, benchTableDefinition<string>>, true>());
            scope.assert(types.equal<IsEqual<standardTableTestBody<string>, benchTableTestBody<string>>, true>());
            return scope.assert.collect();
        }),
        test('preserves engine node and scope types', function (scope) {
            scope.assert(types.equal<IsEqual<Suite, benchSuite>, true>());
            scope.assert(types.equal<IsEqual<Table, benchTable2>, true>());
            scope.assert(types.equal<IsEqual<standardTestBody, benchTestBody>, true>());
            scope.assert(types.equal<IsEqual<TestCase, benchTestCase>, true>());
            scope.assert(types.equal<IsEqual<standardTestNode, benchTestNode>, true>());
            scope.assert(types.equal<IsEqual<standardTestScope, benchTestScope>, true>());
            scope.assert(types.equal<IsEqual<standardTestScopeAssertContext, benchTestScopeAssertContext>, true>());
            return scope.assert.collect();
        }),
        test('infers table rows and parameterized bodies through the standard subpath', function (scope) {
            const authoredTable2 = standardTable({
                cases: [ { value: parameterValue } ],
                test(callbackScope) {
                    scope.assert(types.equal<typeof callbackScope.parameters.value, number>());
                    callbackScope.assert.greaterThan(callbackScope.parameters.value, 0);
                    return callbackScope.assert.collect();
                },
                title: 'rows'
            });
            scope.assert(types.equal<IsEqual<typeof authoredTable2, Table>, true>());
            const body = standardDefineParameterizedTestBody<number>(function (callbackScope, value) {
                callbackScope.assert.equal(value, parameterValue);
                return callbackScope.assert.collect();
            });

            scope.assert(types.rejectsCall('argument-type'), function () {
                return body('invalid');
            });
            const inferredResult8 = isEqualTo<TestCase>()(
                standardTest('parameterized', body(parameterValue))
            );
            scope.assert(types.equal<typeof inferredResult8, true>());
            return scope.assert.collect();
        })
    ]),
    suite('workload types', [
        preservesNamedJSONInputsDeepSuite,
        test('rejects non-JSON input types and non-string names', function (scope) {
            const invalidName = 42;
            scope.assert(types.rejectsCall('argument-type'), function () {
                return benchWorkload('bad', { callback: workloadCallback });
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return benchWorkload('bad', []);
            });
            scope.assert(types.rejectsCall('argument-type'), function () {
                return benchWorkload(invalidName, {});
            });
            return scope.assert.collect();
        })
    ])
]);
