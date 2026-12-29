import { suite, test } from '@overkill-dev/test';
import { createThrownErrorRecord } from '../assertion-protocol/thrown-error-record.ts';
import { diffSchema } from '../test-backbone/diff-schema.ts';
import { currentRunRecordVersion, supportedRunRecordVersionSchema } from '../run-record-header.ts';
import { installNodePlatform } from '../platform/install-node-platform.ts';
import { compareDeepValues, compareStringEquality } from './comparison.ts';
import { defaultSerializationBudget } from './serialized-value-shape.ts';
import { serializeValue, serializeValueWithBudget } from './serialized-value.ts';

installNodePlatform();

export const testNode = suite('Diagnostic safety', [
    test('omits arbitrary objects without calling proxy traps or array accessors', function (scope) {
        let calls = 0;
        const proxy = new Proxy(
            {},
            {
                ownKeys() {
                    calls += 1;
                    return [];
                }
            }
        );
        const array: unknown[] = [ proxy ];
        Object.defineProperty(array, 1, {
            get() {
                calls += 1;
                return 'unexpected';
            }
        });
        scope.assert.deepEqual(serializeValue(array), {
            kind: 'array',
            length: 2,
            entries: [
                {
                    key: { kind: 'string', value: '0' },
                    value: { kind: 'unavailable', reason: 'serialization omitted: proxy' }
                },
                {
                    key: { kind: 'string', value: '1' },
                    value: { kind: 'unavailable', reason: 'serialization omitted: accessor property' }
                }
            ],
            truncation: null
        });
        scope.assert.equal(calls, 0);
        return scope.assert.collect();
    }),
    test('stops work before visiting additional array slots', function (scope) {
        const input = Array.from({ length: 100 }, function (_unusedValue, index) {
            return index;
        });
        scope.assert.deepEqual(serializeValueWithBudget(input, { ...defaultSerializationBudget, visitedNodes: 3 }), {
            kind: 'array',
            length: 100,
            entries: [ { key: { kind: 'string', value: '0' }, value: { kind: 'number', value: 0 } } ],
            truncation: { reason: 'visited-nodes', budget: 3 }
        });
        return scope.assert.collect();
    }),
    test('retains a UTF-8 prefix without splitting a code point', function (scope) {
        scope.assert.deepEqual(serializeValueWithBudget('💥tail', { ...defaultSerializationBudget, stringBytes: 4 }), {
            kind: 'string',
            value: '💥',
            truncation: { reason: 'string-bytes', budget: 4 }
        });
        return scope.assert.collect();
    }),
    test('uses the intrinsic map iterator and preserves cyclic error causes', function (scope) {
        const failure = new Error('test');
        Object.defineProperty(failure, 'cause', { value: failure });
        const input = new Map([ [ 'test', failure ] ]);
        let called = false;
        Object.defineProperty(input, Symbol.iterator, {
            get() {
                called = true;
                return Map.prototype.entries;
            }
        });
        scope.assert.deepEqual(serializeValue(input), {
            kind: 'map',
            size: 1,
            truncation: null,
            entries: [ {
                key: { kind: 'string', value: 'test', truncation: null },
                value: {
                    kind: 'error',
                    message: 'test',
                    name: 'Error',
                    truncation: null,
                    entries: [ { key: { kind: 'string', value: 'cause' }, value: { kind: 'circular', reference: 2 } } ]
                }
            } ]
        });
        scope.assert.equal(called, false);
        return scope.assert.collect();
    }),
    test('keeps only size when a map exceeds the hard traversal ceiling', function (scope) {
        const input = new Map(Array.from({ length: 4097 }, function (_unusedValue, index) {
            return [ index, index ] as const;
        }));
        scope.assert.deepEqual(serializeValue(input), {
            kind: 'map',
            entries: [],
            size: 4097,
            truncation: { reason: 'object-entries', budget: 4096 }
        });
        return scope.assert.collect();
    }),
    test('omits lazy stacks instead of calling application formatters', function (scope) {
        const failure = new Error('test');
        let called = false;
        Object.defineProperty(failure, 'stack', {
            get() {
                called = true;
                return 'unexpected';
            }
        });
        scope.assert.equal(createThrownErrorRecord(failure).stack, '[serialization omitted: stack-accessor]');
        scope.assert.equal(called, false);
        return scope.assert.collect();
    }),
    test('reports the observed first mismatch and marks the rest of the diff omitted', function (scope) {
        const result = compareDeepValues({ nested: { field: 1, later: false } }, { nested: { field: 2, later: true } });
        const path = [
            { kind: 'property', key: { kind: 'string', value: 'nested' } },
            { kind: 'property', key: { kind: 'string', value: 'field' } }
        ];
        scope.assert.equal(result.passed, false);
        scope.assert.deepEqual(result.path, path);
        scope.assert.deepEqual<unknown, unknown>(result.diff, {
            kind: 'partial',
            preview: {
                kind: 'object',
                operations: [ {
                    operation: 'replace',
                    path,
                    from: { kind: 'number', value: 2 },
                    to: { kind: 'number', value: 1 }
                } ]
            },
            omission: { stage: 'serialization', reason: 'collection-diff', limit: null }
        });
        return scope.assert.collect();
    }),
    test('preserves partial diff markers across the record schema', function (scope) {
        const { diff } = compareDeepValues({ field: 1 }, { field: 2 });
        const serialized = JSON.stringify(diff);
        const parsed: unknown = JSON.parse(serialized);
        scope.assert.deepEqual<unknown, unknown>(diffSchema.parse(parsed), diff);
        scope.assert.deepEqual(
            [
                supportedRunRecordVersionSchema.parse(1),
                supportedRunRecordVersionSchema.parse(currentRunRecordVersion)
            ],
            [ 1, 3 ]
        );
        return scope.assert.collect();
    }),
    test('does not build full string hunks for oversized text', function (scope) {
        const result = compareStringEquality('a'.repeat(10_000), 'b'.repeat(10_000));
        scope.assert.equal(result.passed, false);
        scope.assert.equal(result.diff?.kind, 'partial');
        return scope.assert.collect();
    })
]);
