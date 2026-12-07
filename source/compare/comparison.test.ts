import { type TestScope, suite, test } from '@overkill-dev/test';
import { expectPartialDiff } from '../test-support/diagnostic-expectation.ts';

import { compareDeepValues, compareEqualValues, compareStringEquality } from './comparison.ts';
import { failedResult } from './comparison-result.ts';

const namedFunctionFixture = function namedFunction(): number {
    return 1;
};

export const testNode = suite('Value comparison', [
    test('compareEqualValues() uses Object.is primitive semantics', function (scope) {
        scope.assert.equal(compareEqualValues(Number.NaN, Number.NaN).passed, true);
        scope.assert.equal(compareEqualValues(-0, 0).passed, false);
        scope.assert.equal(compareEqualValues(42, 42n).passed, false);

        const symbol = Symbol('same');
        scope.assert.equal(compareEqualValues(symbol, symbol).passed, true);
        scope.assert.equal(compareEqualValues(Symbol('same'), Symbol('same')).passed, false);

        const functionValue = namedFunctionFixture;
        scope.assert.equal(compareEqualValues(functionValue, functionValue).passed, true);
        scope.assert.equal(
            compareEqualValues(function namedFunction() {
                return 1;
            }, function namedFunction() {
                return 1;
            })
                .passed,
            false
        );

        return scope.assert.collect();
    }),
    test(
        'compareStringEquality() emits bounded string hunks for string equality failures only',
        function (scope: TestScope) {
            const result = compareStringEquality('first\nactual\nlast', 'first\nexpected\nlast');
            const { diff } = result;

            scope.assert.equal(result.passed, false);
            scope.assert.deepEqual(result.path, []);
            scope.require.notNull(diff);
            scope.assert.deepEqual(diff, {
                actual: 'first\nactual\nlast',
                expected: 'first\nexpected\nlast',
                hunks: [
                    {
                        actualStart: 1,
                        added: [ 'actual' ],
                        expectedStart: 1,
                        removed: [ 'expected' ]
                    }
                ],
                kind: 'string'
            });
            scope.assert.equal(compareEqualValues('actual', 'expected').diff, null);

            return scope.assert.collect();
        }
    ),
    test('failedResult() uses an empty path for structured diffs without operations', function (scope) {
        const result = failedResult([ 1 ], [ 2 ], { kind: 'array', operations: [] });

        scope.assert.deepEqual(result.path, []);

        return scope.assert.collect();
    }),
    test('distinguishes numeric and primitive edge cases', function (scope: TestScope) {
        scope.assert.equal(compareDeepValues(Number.NaN, Number.NaN).passed, true);
        scope.assert.equal(compareDeepValues(-0, 0).passed, false);
        const { diff } = compareDeepValues(-0, 0);
        scope.require.notNull(diff);
        scope.assert.deepEqual(diff, {
            actual: { kind: 'number', value: '-0' },
            expected: { kind: 'number', value: 0 },
            kind: 'value'
        });
        scope.assert.equal(compareDeepValues(42, 42n).passed, false);

        return scope.assert.collect();
    }),
    test(
        'compares arrays including holes, undefined, length, and paths',
        function (scope: TestScope) {
            const hole: unknown[] = [];
            hole.length = 1;

            const holeResult = compareDeepValues([ undefined ], hole);
            const nestedResult = compareDeepValues([ { count: 1 } ], [ { count: 2 } ]);
            const { diff: lengthDiff } = compareDeepValues([ 1, 2 ], [ 1 ]);

            scope.assert.deepEqual(
                {
                    holePassed: holeResult.passed,
                    holePath: holeResult.path,
                    nestedPath: nestedResult.path
                },
                {
                    holePassed: false,
                    holePath: [ { index: 0, kind: 'index' } ],
                    nestedPath: [
                        { index: 0, kind: 'index' },
                        { kind: 'property', key: { kind: 'string', value: 'count' } }
                    ]
                }
            );
            scope.require.notNull(lengthDiff);
            scope.assert.deepEqual<unknown, unknown>(
                lengthDiff,
                expectPartialDiff({
                    kind: 'array',
                    operations: [
                        {
                            operation: 'add',
                            path: [ { index: 1, kind: 'index' } ],
                            value: { kind: 'number', value: 2 }
                        }
                    ]
                })
            );

            return scope.assert.collect();
        }
    ),
    test(
        'compares enumerable string and symbol data without invoking accessors',
        function (scope: TestScope) {
            const symbolKey = Symbol('id');
            const actual = {
                [symbolKey]: 1,
                get danger() {
                    throw new Error('getter must not run');
                }
            };
            const expected = {
                [symbolKey]: 2,
                get danger() {
                    throw new Error('getter must not run');
                }
            };

            Object.defineProperty(actual, 'hidden', { enumerable: false, value: 1 });
            Object.defineProperty(expected, 'hidden', { enumerable: false, value: 2 });

            const { diff, passed, path } = compareDeepValues(actual, expected);

            scope.assert.deepEqual(
                {
                    passed,
                    path
                },
                {
                    passed: false,
                    path: [ { key: { kind: 'symbol', value: 'Symbol(id)' }, kind: 'property' } ]
                }
            );
            scope.require.notNull(diff);
            scope.assert.deepEqual<unknown, unknown>(
                diff,
                expectPartialDiff({
                    kind: 'object',
                    operations: [
                        {
                            from: { kind: 'number', value: 2 },
                            operation: 'replace',
                            path: [ { key: { kind: 'symbol', value: 'Symbol(id)' }, kind: 'property' } ],
                            to: { kind: 'number', value: 1 }
                        }
                    ]
                })
            );

            return scope.assert.collect();
        }
    ),
    test('ignores non-enumerable properties', function (scope) {
        const actual = {};
        const expected = {};
        Object.defineProperty(actual, 'hidden', { enumerable: false, value: 1 });
        Object.defineProperty(expected, 'hidden', { enumerable: false, value: 2 });

        scope.assert.equal(compareDeepValues(actual, expected).passed, true);

        return scope.assert.collect();
    }),
    test(
        'requires matching class prototypes before enumerable data comparison',
        function (scope: TestScope) {
            const actual = { id: 1 };
            const expected = { id: 1 };
            Object.setPrototypeOf(actual, { constructor: { name: 'Actual' } });
            Object.setPrototypeOf(expected, { constructor: { name: 'Expected' } });

            const result = compareDeepValues(actual, expected);
            const { diff } = result;

            scope.assert.equal(result.passed, false);
            scope.require.notNull(diff);
            scope.assert.deepEqual<unknown, unknown>(diff, expectPartialDiff(null));

            return scope.assert.collect();
        }
    ),
    test(
        'compares Map entries order independently with deep keys and values',
        function (scope) {
            const actual = new Map<unknown, unknown>([
                [ { id: 2 }, { name: 'Grace' } ],
                [ { id: 1 }, { name: 'Ada' } ]
            ]);
            const expected = new Map<unknown, unknown>([
                [ { id: 1 }, { name: 'Ada' } ],
                [ { id: 2 }, { name: 'Grace' } ]
            ]);
            const changed = new Map<unknown, unknown>([
                [ { id: 1 }, { name: 'Ada' } ],
                [ { id: 2 }, { name: 'Katherine' } ]
            ]);
            scope.assert.equal(compareDeepValues(actual, expected).passed, true);

            const changedResult = compareDeepValues(actual, changed);
            scope.assert.equal(changedResult.passed, false);
            scope.assert.deepEqual<unknown, unknown>(
                changedResult.diff,
                expectPartialDiff({
                    kind: 'map',
                    operations: [ {
                        operation: 'missing-entry',
                        key: { kind: 'unavailable', reason: 'serialization omitted: arbitrary object properties' },
                        value: { kind: 'unavailable', reason: 'serialization omitted: arbitrary object properties' }
                    } ]
                })
            );

            return scope.assert.collect();
        }
    ),
    test('reports missing Map entries by key', function (scope: TestScope) {
        const actual = new Map<unknown, unknown>([
            [ { id: 2 }, { name: 'Grace' } ],
            [ { id: 1 }, { name: 'Ada' } ]
        ]);
        const expected = new Map<unknown, unknown>([
            [ { id: 1 }, { name: 'Ada' } ],
            [ { id: 3 }, { name: 'Katherine' } ]
        ]);
        const missingResult = compareDeepValues(actual, expected);
        const missingDiff = missingResult.diff;

        scope.assert.equal(missingResult.passed, false);
        scope.assert.deepEqual<unknown, unknown>(
            missingDiff,
            expectPartialDiff({
                kind: 'map',
                operations: [ {
                    operation: 'missing-entry',
                    key: { kind: 'unavailable', reason: 'serialization omitted: arbitrary object properties' },
                    value: { kind: 'unavailable', reason: 'serialization omitted: arbitrary object properties' }
                } ]
            })
        );

        return scope.assert.collect();
    })
]);
