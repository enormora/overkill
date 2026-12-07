import { type TestScope, suite, test } from '@overkill-dev/test';

import { expectPartialDiff } from '../test-support/diagnostic-expectation.ts';
import {
    compareArrayContainsPartial,
    compareDeepValues,
    compareMembersPartialDeepEqual,
    comparePartialValue
} from './comparison.ts';

export const testNode = suite('Collection comparison', [
    test(
        'compares Set members order independently with deep values',
        function (scope: TestScope) {
            const actual = new Set<unknown>([ { id: 2 }, { id: 1 } ]);
            const expected = new Set<unknown>([ { id: 1 }, { id: 2 } ]);
            const changed = new Set<unknown>([ { id: 1 }, { id: 3 } ]);

            scope.assert.equal(compareDeepValues(actual, expected).passed, true);

            const result = compareDeepValues(actual, changed);
            const { diff } = result;
            scope.assert.equal(result.passed, false);
            scope.assert.deepEqual<unknown, unknown>(
                diff,
                expectPartialDiff({
                    kind: 'set',
                    operations: [ {
                        operation: 'missing-member',
                        value: { kind: 'unavailable', reason: 'serialization omitted: arbitrary object properties' }
                    } ]
                })
            );

            return scope.assert.collect();
        }
    ),
    test('compares Date, RegExp, and Error identity', function (scope: TestScope) {
        const firstError = Object.assign(new TypeError('bad value'), { code: 'A' }) as TypeError & {
            readonly code: string;
        };
        const secondError = Object.assign(new TypeError('bad value'), { code: 'A' }) as TypeError & {
            readonly code: string;
        };

        scope.assert.deepEqual(
            [
                compareDeepValues(new Date('2026-07-29T00:00:00.000Z'), new Date('2026-07-29T00:00:00.000Z'))
                    .passed,
                compareDeepValues(new Date('2026-07-29T00:00:00.000Z'), new Date('2026-07-30T00:00:00.000Z'))
                    .passed,
                compareDeepValues(/abc/giu, /abc/giu).passed,
                compareDeepValues(/abc/giu, /abc/giv).passed,
                compareDeepValues(firstError, secondError).passed
            ],
            [ true, false, true, false, true ]
        );
        const errorDiff = compareDeepValues(new Error('actual'), new Error('expected')).diff;
        scope.require.notNull(errorDiff);
        scope.assert.deepEqual<unknown, unknown>(
            errorDiff,
            expectPartialDiff({
                kind: 'object',
                operations: [
                    {
                        from: { kind: 'string', truncation: null, value: 'expected' },
                        operation: 'replace',
                        path: [ { key: { kind: 'string', value: 'message' }, kind: 'property' } ],
                        to: { kind: 'string', truncation: null, value: 'actual' }
                    }
                ]
            })
        );

        return scope.assert.collect();
    }),
    test('compares opaque built-ins by reference identity', function (scope) {
        const promise = Promise.resolve();
        const weakMap = new WeakMap<Record<string, unknown>, unknown>();
        const weakSet = new WeakSet<Record<string, unknown>>();

        scope.assert.equal(compareDeepValues(promise, promise).passed, true);
        scope.assert.equal(compareDeepValues(Promise.resolve(), Promise.resolve()).passed, false);
        scope.assert.equal(compareDeepValues(weakMap, weakMap).passed, true);
        scope.assert.equal(
            compareDeepValues(
                new WeakMap<Record<string, unknown>, unknown>(),
                new WeakMap<Record<string, unknown>, unknown>()
            )
                .passed,
            false
        );
        scope.assert.equal(compareDeepValues(weakSet, weakSet).passed, true);
        scope.assert.equal(
            compareDeepValues(new WeakSet<Record<string, unknown>>(), new WeakSet<Record<string, unknown>>())
                .passed,
            false
        );

        return scope.assert.collect();
    }),
    test('preserves repeated reference topology', function (scope) {
        const actualShared = { left: null, right: null };
        const expectedShared = { left: null, right: null };
        const actual = { left: actualShared, right: actualShared };
        const expected = { left: expectedShared, right: expectedShared };
        const mismatchedExpected = {
            left: { left: null, right: null },
            right: { left: null, right: null }
        };
        scope.assert.equal(compareDeepValues(actual, expected).passed, true);
        scope.assert.equal(compareDeepValues(actual, mismatchedExpected).passed, false);

        return scope.assert.collect();
    }),
    test('preserves cycle topology', function (scope) {
        const actualCycle = {};
        const expectedCycle = {};
        Object.defineProperty(actualCycle, 'left', { enumerable: true, value: actualCycle });
        Object.defineProperty(expectedCycle, 'left', { enumerable: true, value: expectedCycle });

        scope.assert.equal(compareDeepValues(actualCycle, expectedCycle).passed, true);

        return scope.assert.collect();
    }),
    test('reports small binary diffs', function (scope: TestScope) {
        const { diff } = compareDeepValues(Uint8Array.from([ 1, 9, 3 ]), Uint8Array.from([ 1, 2, 3 ]));

        scope.assert.deepEqual<unknown, unknown>(diff, {
            kind: 'binary',
            actualSize: 3,
            expectedSize: 3,
            actualHash: 'f5ab726034d08307784eca5eebd581313a2c70187213baa1bacbb88d59d55623',
            expectedHash: '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81',
            ranges: [ { offset: 1, actual: [ 9, 3 ], expected: [ 2, 3 ] } ]
        });

        return scope.assert.collect();
    }),
    test('retains the observed binary mismatch without hashing bytes beyond the budget', function (scope: TestScope) {
        const largeActual = Uint8Array.from({ length: 101 }, function value(unusedValue, index) {
            scope.assert.equal(unusedValue, undefined);

            return index === 50 ? 255 : 1;
        });
        const largeExpected = Uint8Array.from({ length: 101 }, function value() {
            return 1;
        });
        const { diff } = compareDeepValues(largeActual, largeExpected);

        scope.assert.deepEqual<unknown, unknown>(diff, {
            kind: 'partial',
            preview: {
                kind: 'array',
                operations: [ {
                    operation: 'replace',
                    path: [ { kind: 'byte', offset: 50 } ],
                    from: { kind: 'number', value: 1 },
                    to: { kind: 'number', value: 255 }
                } ]
            },
            omission: { stage: 'serialization', reason: 'diff-input', limit: 100 }
        });

        return scope.assert.collect();
    }),
    test('comparePartialValue() matches only the expected structural subset', function (scope: TestScope) {
        scope.assert.equal(comparePartialValue([ 1, { ok: true }, 3 ], [ 1, { ok: true } ]).passed, true);
        scope.assert.equal(comparePartialValue({ extra: true, id: 1 }, { id: 1 }).passed, true);
        scope.assert.equal(
            comparePartialValue(
                new Map<unknown, unknown>([ [ { id: 1 }, { role: 'admin', user: 'ada' } ] ]),
                new Map<unknown, unknown>([
                    [ { id: 1 }, { role: 'admin' } ]
                ])
            )
                .passed,
            true
        );
        scope.assert.equal(
            comparePartialValue(
                new Set<unknown>([ { id: 1, name: 'Ada' } ]),
                new Set<unknown>([
                    { id: 1 }
                ])
            )
                .passed,
            true
        );

        const missingProperty = comparePartialValue({ id: 1 }, { id: 1, name: 'Ada' });
        const missingPropertyDiff = missingProperty.diff;
        scope.require.notNull(missingPropertyDiff);
        scope.assert.deepEqual<unknown, unknown>(
            missingPropertyDiff,
            expectPartialDiff({
                kind: 'object',
                operations: [
                    {
                        operation: 'missing-property',
                        path: [ { key: { kind: 'string', value: 'name' }, kind: 'property' } ],
                        value: { kind: 'string', truncation: null, value: 'Ada' }
                    }
                ]
            })
        );

        return scope.assert.collect();
    }),
    test(
        'compareArrayContainsPartial() and compareMembersPartialDeepEqual() report missing members',
        function (scope: TestScope) {
            const contains = compareArrayContainsPartial([ { id: 1 } ], { id: 2 });
            const members = compareMembersPartialDeepEqual([ { id: 1 }, { id: 2 } ], [ { id: 2 }, { id: 3 } ]);
            const containsDiff = contains.diff;
            const membersDiff = members.diff;

            scope.assert.deepEqual(
                {
                    containsPassed: contains.passed,
                    membersPassed: members.passed
                },
                {
                    containsPassed: false,
                    membersPassed: false
                }
            );
            const missingMember = {
                kind: 'array',
                operations: [ {
                    operation: 'missing-member',
                    value: { kind: 'unavailable', reason: 'serialization omitted: arbitrary object properties' }
                } ]
            };
            scope.assert.deepEqual<unknown, unknown>(containsDiff, missingMember);
            scope.assert.deepEqual<unknown, unknown>(membersDiff, missingMember);

            return scope.assert.collect();
        }
    )
]);
