import { suite, test } from '@overkill-dev/test';
import { serializedValueSchema } from './serialized-value-schema.ts';
import type { SerializedValue } from './serialized-value-shape.ts';
import { encodeTableParameters } from './table-parameter-encoding.ts';

function encodeParameter(value: unknown): SerializedValue {
    const encoded: unknown = JSON.parse(encodeTableParameters(value));
    return serializedValueSchema.parse(encoded);
}

function rejectIntrospection(reason: unknown): ProxyHandler<Record<string, unknown>> {
    return {
        ownKeys() {
            throw reason;
        }
    };
}

const entriesBeyondLimit = 101;
const textLimit = 8192;

function indexesBeyondLimit(): readonly number[] {
    return Array.from({ length: entriesBeyondLimit }, function indexAt(_unusedValue, index) {
        return index;
    });
}

export const testNode = suite('Table parameter identity', [
    test('distinguishes scalar values with identical JSON encodings', function (scope) {
        const values = [ undefined, null, -0, 0, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1n ];
        scope.assert.deepEqual(values.map(encodeParameter), [
            { kind: 'undefined' },
            { kind: 'null' },
            { kind: 'number', value: '-0' },
            { kind: 'number', value: 0 },
            { kind: 'number', value: 'NaN' },
            { kind: 'number', value: 'Infinity' },
            { kind: 'number', value: '-Infinity' },
            { kind: 'bigint', value: '1' }
        ]);
        return scope.assert.collect();
    }),
    test('preserves symbol keys and distinguishes an accessor from undefined', function (scope) {
        const record = Object.defineProperty({ [Symbol.for('key')]: true, unset: undefined }, 'value', {
            enumerable: true,
            get(): never {
                throw new Error('parameter accessor should not run');
            }
        });
        scope.assert.deepEqual(encodeParameter(record), {
            kind: 'object',
            constructorName: 'Object',
            entries: [
                { key: { kind: 'string', value: 'unset' }, value: { kind: 'undefined' } },
                {
                    key: { kind: 'string', value: 'value' },
                    value: { kind: 'unavailable', reason: 'accessor property was not invoked' }
                },
                { key: { kind: 'symbol', value: 'Symbol.for(key)' }, value: { kind: 'boolean', value: true } }
            ],
            truncation: null
        });
        return scope.assert.collect();
    }),
    test('retains the UTF-8 prefix used for long table identities', function (scope) {
        const prefix = 'a'.repeat(textLimit - 1);
        scope.assert.deepEqual(encodeParameter(`${prefix}猫`), {
            kind: 'string',
            value: prefix,
            truncation: { reason: 'string-bytes', budget: textLimit }
        });
        return scope.assert.collect();
    }),
    test('distinguishes collection limits and a sparse array slot', function (scope) {
        const sparse: unknown[] = [];
        sparse.length = entriesBeyondLimit;
        const indexes = indexesBeyondLimit();
        const map = new Map(indexes.map(function keyValue(index) {
            return [ index, index ];
        }));
        scope.assert.partialDeepEqual(encodeParameter(sparse), {
            kind: 'array',
            length: entriesBeyondLimit,
            truncation: { reason: 'array-entries', budget: 100 },
            entries: [ { key: { kind: 'string', value: '0' }, value: { kind: 'unavailable', reason: 'array hole' } } ]
        });
        scope.assert.partialDeepEqual(encodeParameter(map), {
            kind: 'map',
            size: entriesBeyondLimit,
            truncation: { reason: 'object-entries', budget: 100 }
        });
        scope.assert.partialDeepEqual(encodeParameter(new Set(indexes)), {
            kind: 'set',
            size: entriesBeyondLimit,
            truncation: { reason: 'object-entries', budget: 100 }
        });
        return scope.assert.collect();
    }),
    test('encodes detached introspection from an inaccessible parameter without throwing', function (scope) {
        const unavailable = [ new Error('denied'), 'denied' ].map(function encodeInaccessible(reason) {
            return encodeParameter(new Proxy({}, rejectIntrospection(reason)));
        });
        scope.assert.deepEqual(
            unavailable,
            [ 'denied', 'object introspection failed' ].map(function expected(reason) {
                return {
                    kind: 'object',
                    constructorName: 'Object',
                    truncation: null,
                    entries: [ {
                        key: { kind: 'string', value: '<introspection>' },
                        value: { kind: 'unavailable', reason }
                    } ]
                };
            })
        );
        return scope.assert.collect();
    }),
    test('keeps the binary view type and visible bytes in table identities', function (scope) {
        const source = Uint8Array.of(1, 2, 3);
        const data = new DataView(source.buffer, 1, 2);
        const wide = new Uint16Array(entriesBeyondLimit);
        scope.assert.deepEqual(encodeParameter(data), {
            kind: 'data-view',
            byteLength: 2,
            bytes: [ 2, 3 ],
            truncation: null
        });
        scope.assert.deepEqual(encodeParameter(source.buffer), {
            kind: 'array-buffer',
            byteLength: 3,
            bytes: [ 1, 2, 3 ],
            truncation: null
        });
        scope.assert.partialDeepEqual(encodeParameter(wide), {
            kind: 'typed-array',
            byteLength: 202,
            constructorName: 'Uint16Array',
            length: entriesBeyondLimit,
            truncation: { reason: 'array-entries', budget: 100 }
        });
        return scope.assert.collect();
    }),
    test('keeps invalid dates, errors and opaque built-ins distinct', function (scope) {
        const reason = new Error('table failure');
        const values = [ new Date(Number.NaN), reason, Promise.resolve(), new WeakMap(), new WeakSet() ];
        scope.assert.deepEqual(values.map(encodeParameter), [
            { kind: 'date', value: null },
            { kind: 'error', name: 'Error', message: 'table failure', entries: [], truncation: null },
            { kind: 'opaque', type: 'promise' },
            { kind: 'opaque', type: 'weak-map' },
            { kind: 'opaque', type: 'weak-set' }
        ]);
        return scope.assert.collect();
    })
]);
