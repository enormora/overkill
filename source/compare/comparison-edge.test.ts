import { type TestScope, suite, test } from '@overkill-dev/test';
import { expectPartialDiff } from '../test-support/diagnostic-expectation.ts';

import { rawProperty } from './raw-comparison.ts';
import {
    compareArrayContainsPartial,
    compareDeepValues,
    compareMembersPartialDeepEqual,
    comparePartialValue,
    compareStringEquality
} from './comparison.ts';

export const testNode = suite('Value comparison edge cases', [
    test('raw properties tolerate inaccessible proxy descriptors', function (scope) {
        const value = new Proxy(
            { value: 42 },
            {
                getOwnPropertyDescriptor() {
                    throw new Error('Descriptor unavailable.');
                }
            }
        );
        scope.assert.deepEqual(rawProperty(value, 'value'), { key: 'value', value: { accessor: true } });
        return scope.assert.collect();
    }),
    test('array differences ignore shared sparse positions', function (scope) {
        const actual = [ 'actual' ];
        const expected = [ 'expected' ];
        actual.length = 2;
        expected.length = 2;
        const result = compareDeepValues(actual, expected);
        scope.assert.partialDeepEqual(result, {
            passed: false,
            diff: {
                kind: 'partial',
                preview: {
                    kind: 'array',
                    operations: [ { operation: 'replace', path: [ { kind: 'index', index: 0 } ] } ]
                }
            }
        });
        return scope.assert.collect();
    }),
    test('reports the observed name mismatch for different error prototypes', function (scope) {
        const result = compareDeepValues(new TypeError('failure'), new Error('failure'));
        scope.assert.equal(result.passed, false);
        scope.assert.deepEqual<unknown, unknown>(
            result.diff,
            expectPartialDiff({
                kind: 'object',
                operations: [ {
                    operation: 'replace',
                    path: [ { kind: 'property', key: { kind: 'string', value: 'name' } } ],
                    from: { kind: 'string', value: 'Error', truncation: null },
                    to: { kind: 'string', value: 'TypeError', truncation: null }
                } ]
            })
        );
        return scope.assert.collect();
    }),

    test('compareStringEquality() returns no diff for equal strings', function (scope) {
        scope.assert.deepEqual(compareStringEquality('same', 'same'), {
            actual: { kind: 'string', truncation: null, value: 'same' },
            diff: null,
            expected: { kind: 'string', truncation: null, value: 'same' },
            passed: true,
            path: []
        });

        return scope.assert.collect();
    }),
    test('compareDeepValues() rejects mismatched container kinds', function (scope) {
        scope.assert.equal(compareDeepValues([ 1 ], { 0: 1 }).passed, false);
        scope.assert.equal(compareDeepValues(new Map(), new Set()).passed, false);
        scope.assert.equal(compareDeepValues(new Set(), new Map()).passed, false);
        scope.assert.equal(compareDeepValues(new Date(), {}).passed, false);
        scope.assert.equal(compareDeepValues(/a/u, {}).passed, false);
        scope.assert.equal(compareDeepValues(Promise.resolve(), {}).passed, false);

        return scope.assert.collect();
    }),
    test('compareDeepValues() treats unavailable object introspection as a mismatch', function (scope) {
        const ownKeysProxy = new Proxy(
            {},
            {
                ownKeys() {
                    throw new Error('keys unavailable');
                }
            }
        );
        const prototypeProxy = new Proxy(
            {},
            {
                getPrototypeOf() {
                    throw new Error('prototype unavailable');
                }
            }
        );

        scope.assert.equal(compareDeepValues(ownKeysProxy, {}).passed, false);
        scope.assert.equal(compareDeepValues(prototypeProxy, {}).passed, false);

        return scope.assert.collect();
    }),
    test('compareDeepValues() emits object remove and add operations', function (scope: TestScope) {
        const missing = compareDeepValues({ id: 1 }, { id: 1, name: 'Ada' });
        const extra = compareDeepValues({ id: 1, name: 'Ada' }, { id: 1 });
        const missingDiff = missing.diff;
        const extraDiff = extra.diff;

        scope.require.notNull(missingDiff);
        scope.assert.deepEqual<unknown, unknown>(
            missingDiff,
            expectPartialDiff({
                kind: 'object',
                operations: [
                    {
                        operation: 'remove',
                        path: [ { key: { kind: 'string', value: 'name' }, kind: 'property' } ],
                        value: { kind: 'string', truncation: null, value: 'Ada' }
                    }
                ]
            })
        );
        scope.require.notNull(extraDiff);
        scope.assert.deepEqual<unknown, unknown>(
            extraDiff,
            expectPartialDiff({
                kind: 'object',
                operations: [
                    {
                        operation: 'add',
                        path: [ { key: { kind: 'string', value: 'name' }, kind: 'property' } ],
                        value: { kind: 'string', truncation: null, value: 'Ada' }
                    }
                ]
            })
        );

        return scope.assert.collect();
    }),
    test('compareDeepValues() emits array removal for missing actual indexes', function (scope: TestScope) {
        const { diff } = compareDeepValues([ 1 ], [ 1, 2 ]);

        scope.require.notNull(diff);
        scope.assert.deepEqual<unknown, unknown>(
            diff,
            expectPartialDiff({
                kind: 'array',
                operations: [
                    {
                        operation: 'remove',
                        path: [ { index: 1, kind: 'index' } ],
                        value: { kind: 'number', value: 2 }
                    }
                ]
            })
        );

        return scope.assert.collect();
    }),
    test('compareDeepValues() handles ArrayBuffer and byte length mismatches', function (scope: TestScope) {
        const changed = compareDeepValues(Uint8Array.from([ 1 ]).buffer, Uint8Array.from([ 2 ]).buffer);
        const longer = compareDeepValues(Uint8Array.from([ 1, 2 ]), Uint8Array.from([ 1 ]));
        const changedDiff = changed.diff;
        const longerDiff = longer.diff;

        scope.require.notNull(changedDiff);
        scope.assert.partialDeepEqual<unknown, unknown>(changedDiff, {
            kind: 'binary',
            actualSize: 1,
            expectedSize: 1,
            ranges: [ { offset: 0, actual: [ 1 ], expected: [ 2 ] } ]
        });
        scope.require.notNull(longerDiff);
        scope.assert.partialDeepEqual<unknown, unknown>(longerDiff, {
            kind: 'binary',
            actualSize: 2,
            expectedSize: 1,
            ranges: [ { offset: 1, actual: [ 2 ], expected: [] } ]
        });

        return scope.assert.collect();
    }),
    test('compareDeepValues() reports Error name and enumerable data differences', function (scope: TestScope) {
        const actual = new Error('same');
        const expected = new Error('same');
        const actualData = Object.assign(new Error('same'), { code: 'actual' }) as Error & {
            readonly code: string;
        };
        const expectedData = Object.assign(new Error('same'), { code: 'expected' }) as Error & {
            readonly code: string;
        };

        Object.defineProperty(actual, 'name', { value: 'TypeError' });

        const nameDiff = compareDeepValues(actual, expected).diff;
        scope.require.notNull(nameDiff);
        scope.assert.deepEqual<unknown, unknown>(
            nameDiff,
            expectPartialDiff({
                kind: 'object',
                operations: [ {
                    operation: 'replace',
                    path: [ { kind: 'property', key: { kind: 'string', value: 'name' } } ],
                    from: { kind: 'string', value: 'Error', truncation: null },
                    to: { kind: 'string', value: 'TypeError', truncation: null }
                } ]
            })
        );
        scope.assert.deepEqual(compareDeepValues(actualData, expectedData).path, [
            { key: { kind: 'string', value: 'code' }, kind: 'property' }
        ]);

        return scope.assert.collect();
    }),
    test(
        'comparePartialValue() handles primitive, array, built-in, and opaque failures',
        function (scope) {
            scope.assert.equal(comparePartialValue(1, 2).passed, false);
            scope.assert.equal(comparePartialValue({}, [ 1 ]).passed, false);
            scope.assert.equal(comparePartialValue([ 1 ], [ 1, 2 ]).passed, false);
            scope.assert.equal(comparePartialValue(new Date('2026-07-29'), new Date('2026-07-29')).passed, true);
            scope.assert.equal(comparePartialValue(new Date('2026-07-29'), new Date('2026-07-30')).passed, false);
            scope.assert.equal(comparePartialValue(/a/gu, /a/gu).passed, true);
            scope.assert.equal(comparePartialValue(/a/gu, /a/u).passed, false);
            scope.assert.equal(comparePartialValue(Promise.resolve(), Promise.resolve()).passed, false);

            return scope.assert.collect();
        }
    ),
    test('comparePartialValue() preserves repeated reference topology', function (scope) {
        const shared = { value: 1 };
        const actual = { left: shared, right: shared };
        const expected = {
            left: { value: 1 },
            right: { value: 1 }
        };

        scope.assert.equal(comparePartialValue(actual, expected).passed, false);

        return scope.assert.collect();
    }),
    test('comparePartialValue() handles Map, Set, Error, and binary subsets', function (scope: TestScope) {
        scope.assert.deepEqual(
            [
                compareDeepValues(new Map([ [ 'id', 1 ] ]), new Map()).passed,
                compareDeepValues(new Set([ 1 ]), new Set()).passed,
                comparePartialValue({}, new Map()).passed,
                comparePartialValue({}, new Set()).passed,
                comparePartialValue(new Uint8Array([ 1 ]), new Uint8Array([ 1 ])).passed,
                comparePartialValue(new Uint8Array([ 1 ]), new Uint8Array([ 2 ])).passed,
                comparePartialValue(new Error('actual'), new Error('expected')).passed
            ],
            [ false, false, false, false, true, false, false ]
        );
        const mapDiff = comparePartialValue(new Map(), new Map([ [ 'id', 1 ] ])).diff;
        const setDiff = comparePartialValue(new Set(), new Set([ 1 ])).diff;
        scope.require.notNull(mapDiff);
        scope.assert.deepEqual<unknown, unknown>(
            mapDiff,
            expectPartialDiff({
                kind: 'map',
                operations: [
                    {
                        key: { kind: 'string', truncation: null, value: 'id' },
                        operation: 'missing-entry',
                        value: { kind: 'number', value: 1 }
                    }
                ]
            })
        );
        scope.require.notNull(setDiff);
        scope.assert.deepEqual<unknown, unknown>(
            setDiff,
            expectPartialDiff({
                kind: 'set',
                operations: [ { operation: 'missing-member', value: { kind: 'number', value: 1 } } ]
            })
        );

        return scope.assert.collect();
    }),
    test('array membership comparisons report pass and invalid operand cases', function (scope) {
        scope.assert.equal(compareArrayContainsPartial([ { id: 1 } ], { id: 1 }).passed, true);
        scope.assert.equal(compareArrayContainsPartial({ id: 1 }, { id: 1 }).passed, false);
        scope.assert.equal(compareMembersPartialDeepEqual([ { id: 1 } ], { id: 1 }).passed, false);

        return scope.assert.collect();
    })
]);
