import { suite, test } from '@overkill-dev/test';

import { installNodePlatform } from '../platform/install-node-platform.ts';
import { serializeValue, serializeValueWithBudget } from './serialized-value.ts';

installNodePlatform();

export const testNode = suite('Serialized values', [
    test('preserves primitive edge cases explicitly', function (scope) {
        const symbol = Symbol.for('id');

        scope.assert.deepEqual(
            [
                serializeValue(undefined),
                serializeValue(null),
                serializeValue(true),
                serializeValue(false),
                serializeValue(Number.NaN),
                serializeValue(-0),
                serializeValue(0),
                serializeValue(Number.POSITIVE_INFINITY),
                serializeValue(Number.NEGATIVE_INFINITY),
                serializeValue(42n),
                serializeValue('value'),
                serializeValue(symbol)
            ],
            [
                { kind: 'undefined' },
                { kind: 'null' },
                { kind: 'boolean', value: true },
                { kind: 'boolean', value: false },
                { kind: 'number', value: 'NaN' },
                { kind: 'number', value: '-0' },
                { kind: 'number', value: 0 },
                { kind: 'number', value: 'Infinity' },
                { kind: 'number', value: '-Infinity' },
                { kind: 'bigint', value: '42' },
                { kind: 'string', truncation: null, value: 'value' },
                { kind: 'symbol', value: 'Symbol.for(id)' }
            ]
        );

        return scope.assert.collect();
    }),
    test('retains array holes and function names without reading object accessors', function (scope) {
        const input: unknown[] = [ 'present' ];
        input.length = 2;
        input.push(function example() {
            return 'ignored';
        });
        Object.defineProperty(input, 3, {
            get() {
                throw new Error('getter must not run');
            }
        });
        scope.assert.deepEqual(serializeValue(input), {
            kind: 'array',
            length: 4,
            truncation: null,
            entries: [
                { key: { kind: 'string', value: '0' }, value: { kind: 'string', truncation: null, value: 'present' } },
                { key: { kind: 'string', value: '1' }, value: { kind: 'unavailable', reason: 'array hole' } },
                { key: { kind: 'string', value: '2' }, value: { id: 2, kind: 'function', name: 'example' } },
                {
                    key: { kind: 'string', value: '3' },
                    value: { kind: 'unavailable', reason: 'serialization omitted: accessor property' }
                }
            ]
        });
        return scope.assert.collect();
    }),
    test('handles maps and sets', function (scope) {
        const mapValue = serializeValue(new Map<unknown, unknown>([ [ { id: 1 }, { name: 'Ada' } ] ]));
        const setValue = serializeValue(new Set<unknown>([ { id: 1 } ]));

        scope.assert.equal(mapValue.kind, 'map');
        scope.assert.equal(setValue.kind, 'set');

        return scope.assert.collect();
    }),
    test('handles errors, dates, and regexps', function (scope) {
        const errorValue = serializeValue(new TypeError('bad value'));
        const dateValue = serializeValue(new Date('2026-07-29T00:00:00.000Z'));
        const regexpValue = serializeValue(/overkill/giu);

        scope.assert.deepEqual(errorValue, {
            entries: [],
            kind: 'error',
            message: 'bad value',
            name: 'TypeError',
            truncation: null
        });
        scope.assert.deepEqual(dateValue, { kind: 'date', value: '2026-07-29T00:00:00.000Z' });
        scope.assert.deepEqual(regexpValue, { flags: 'giu', kind: 'regexp', source: 'overkill' });

        return scope.assert.collect();
    }),
    test('handles opaque references', function (scope) {
        const promiseValue = serializeValue(Promise.resolve());
        const weakMapValue = serializeValue(new WeakMap<Record<string, unknown>, unknown>());
        const weakSetValue = serializeValue(new WeakSet<Record<string, unknown>>());

        scope.assert.deepEqual([
            promiseValue,
            weakMapValue,
            weakSetValue
        ], [
            { kind: 'opaque', type: 'promise' },
            { kind: 'opaque', type: 'weak-map' },
            { kind: 'opaque', type: 'weak-set' }
        ]);

        return scope.assert.collect();
    }),
    test('handles binary value kinds', function (scope) {
        const buffer = Buffer.from([ 1, 2, 3 ]);
        const arrayBuffer = Uint8Array.from([ 4, 5 ]).buffer;
        const view = new DataView(Uint8Array.from([ 6, 7, 8 ]).buffer, 1, 2);
        const typed = new Uint16Array([ 256, 1 ]);

        scope.assert.deepEqual(serializeValue(buffer), {
            byteLength: 3,
            bytes: [ 1, 2, 3 ],
            constructorName: 'Buffer',
            kind: 'typed-array',
            length: 3,
            truncation: null
        });
        scope.assert.deepEqual(serializeValue(arrayBuffer), {
            byteLength: 2,
            bytes: [ 4, 5 ],
            kind: 'array-buffer',
            truncation: null
        });
        scope.assert.deepEqual(serializeValue(view), {
            byteLength: 2,
            bytes: [ 7, 8 ],
            kind: 'data-view',
            truncation: null
        });
        scope.assert.deepEqual(serializeValue(typed), {
            byteLength: 4,
            bytes: [ 0, 1, 1, 0 ],
            constructorName: 'Uint16Array',
            kind: 'typed-array',
            length: 2,
            truncation: null
        });

        return scope.assert.collect();
    }),
    test('represents cycles and repeated references', function (scope) {
        const node: unknown[] = [];
        node.push(node, node);
        scope.assert.deepEqual(serializeValue(node), {
            kind: 'array',
            length: 2,
            truncation: null,
            entries: [
                { key: { kind: 'string', value: '0' }, value: { kind: 'circular', reference: 1 } },
                { key: { kind: 'string', value: '1' }, value: { kind: 'circular', reference: 1 } }
            ]
        });
        return scope.assert.collect();
    }),
    test('records depth and byte omissions separately', function (scope) {
        const budget = {
            arrayEntries: 100,
            depth: 1,
            objectEntries: 100,
            operandBytes: 10_000,
            stringBytes: 100,
            visitedNodes: 100
        };
        scope.assert.deepEqual(serializeValueWithBudget([ [ [ 1 ] ] ], budget), {
            kind: 'array',
            length: 1,
            truncation: null,
            entries: [ {
                key: { kind: 'string', value: '0' },
                value: {
                    kind: 'array',
                    length: 1,
                    truncation: null,
                    entries: [ {
                        key: { kind: 'string', value: '0' },
                        value: { kind: 'unavailable', reason: 'serialization omitted: depth (1)' }
                    } ]
                }
            } ]
        });
        scope.assert.deepEqual(serializeValueWithBudget('bounded', { ...budget, operandBytes: 20 }), {
            kind: 'unavailable',
            reason: 'serialization omitted: serialized-bytes (20)'
        });
        return scope.assert.collect();
    })
]);
