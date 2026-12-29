import { suite, test } from '@overkill-dev/test';
import { createThrownErrorRecord } from '../assertion-protocol/thrown-error-record.ts';
import { installNodePlatform } from '../platform/install-node-platform.ts';
import { compareDeepValues, comparePartialValue } from './comparison.ts';
import { withSerializationBudget } from './serialization-context.ts';
import { defaultSerializationBudget } from './serialized-value-shape.ts';
import { serializeValue, serializeValueWithBudget } from './serialized-value.ts';

installNodePlatform();

const binary = Uint8Array.of(1, 2, 3, 4);
const byteTruncationCases = [
    { budgets: { arrayEntries: 2 }, reason: 'array-entries' },
    { budgets: { operandBytes: 104 }, reason: 'serialized-bytes' },
    { budgets: { visitedNodes: 3 }, reason: 'visited-nodes' }
];

function emptySlots(length: number): readonly unknown[] {
    const sparse: unknown[] = [];
    sparse.length = length;
    return sparse;
}

export const testNode = suite('Diagnostic limits', [
    test('accounts for byte retention, traversal and entry ceilings separately', function (scope) {
        const actual = byteTruncationCases.map(function projectBytes({ budgets }) {
            return serializeValueWithBudget(binary, { ...defaultSerializationBudget, ...budgets });
        });
        const expected = byteTruncationCases.map(function expectedBytePreview({ reason }) {
            return {
                kind: 'typed-array',
                constructorName: 'Uint8Array',
                length: 4,
                byteLength: 4,
                bytes: [ 1, 2 ],
                truncation: { reason, budget: 2 }
            };
        });
        scope.assert.deepEqual(actual, expected);
        return scope.assert.collect();
    }),
    test('reads shared bytes without calling instance accessors and omits detached bytes', function (scope) {
        const shared = new SharedArrayBuffer(2);
        const view = new Uint8Array(shared);
        view.set([ 9, 8 ]);
        Object.defineProperty(shared, 'byteLength', {
            get(): never {
                throw new Error('shared buffer accessor should not run');
            }
        });
        const detached = new ArrayBuffer(2);
        detached.transfer();
        scope.assert.deepEqual(
            [ serializeValue(shared), serializeValue(detached) ],
            [
                { kind: 'array-buffer', byteLength: 2, bytes: [ 9, 8 ], truncation: null },
                { kind: 'unavailable', reason: 'serialization omitted: intrinsic value unavailable' }
            ]
        );
        return scope.assert.collect();
    }),
    test('never invents a byte mismatch beyond the retained prefix', function (scope) {
        const before = Uint8Array.of(1, 2, 3);
        const after = Uint8Array.of(1, 2, 4);
        const result = withSerializationBudget({ ...defaultSerializationBudget, arrayEntries: 2 }, function compare() {
            return compareDeepValues(after, before);
        });
        scope.assert.equal(result.passed, false);
        scope.assert.deepEqual<unknown, unknown>(result.diff, {
            kind: 'partial',
            preview: null,
            omission: { stage: 'serialization', reason: 'diff-input', limit: 2 }
        });
        return scope.assert.collect();
    }),
    test('keeps bounded first mismatch evidence when the matching key is too long', function (scope) {
        const key = 'field'.repeat(2000);
        const result = compareDeepValues({ [key]: 1 }, { [key]: 2 });
        scope.assert.deepEqual<unknown, unknown>(result.diff, {
            kind: 'partial',
            preview: { kind: 'value', actual: { kind: 'number', value: 1 }, expected: { kind: 'number', value: 2 } },
            omission: { stage: 'serialization', reason: 'path-bytes', limit: 8192 }
        });
        return scope.assert.collect();
    }),
    test('reports missing array slots without treating them as explicit undefined', function (scope) {
        const sparse = emptySlots(1);
        const partial = comparePartialValue(sparse, [ undefined ]);
        const exact = compareDeepValues(sparse, [ undefined ]);
        scope.assert.deepEqual<unknown, unknown>(partial.diff, {
            kind: 'partial',
            preview: {
                kind: 'array',
                operations: [ { operation: 'missing-index', index: 0, value: { kind: 'undefined' } } ]
            },
            omission: { stage: 'serialization', reason: 'collection-diff', limit: null }
        });
        scope.assert.deepEqual<unknown, unknown>(exact.diff, {
            kind: 'partial',
            preview: {
                kind: 'array',
                operations: [ {
                    operation: 'remove',
                    path: [ { kind: 'index', index: 0 } ],
                    value: { kind: 'undefined' }
                } ]
            },
            omission: { stage: 'serialization', reason: 'collection-diff', limit: null }
        });
        return scope.assert.collect();
    }),
    test('leaves no key witness when finding an extra key would exceed the witness limit', function (scope) {
        const common = Object.fromEntries(Array.from({ length: 64 }, function key(_unusedValue, index) {
            return [ `key${index}`, index ];
        }));
        const result = compareDeepValues({ ...common, extra: true }, common);
        scope.assert.equal(result.passed, false);
        scope.assert.deepEqual<unknown, unknown>(result.diff, {
            kind: 'partial',
            preview: null,
            omission: { stage: 'serialization', reason: 'collection-diff', limit: null }
        });
        return scope.assert.collect();
    }),
    test('applies a hard collection ceiling even to a caller-supplied unbounded limit', function (scope) {
        const input = new Set(Array.from({ length: 4097 }, function member(_unusedValue, index) {
            return index;
        }));
        scope.assert.deepEqual(
            serializeValueWithBudget(input, {
                ...defaultSerializationBudget,
                objectEntries: Number.POSITIVE_INFINITY
            }),
            { kind: 'set', size: 4097, values: [], truncation: { reason: 'object-entries', budget: 4096 } }
        );
        return scope.assert.collect();
    }),
    test('bounds long BigInt and symbol descriptions without confusing them with complete values', function (scope) {
        const large = 2n ** 4096n;
        const textBudget = { ...defaultSerializationBudget, stringBytes: 1 };
        scope.assert.deepEqual([
            serializeValue(large),
            serializeValue(-large),
            serializeValue(Symbol(undefined)),
            serializeValueWithBudget(123n, textBudget),
            serializeValueWithBudget(Symbol.for('long'), textBudget)
        ], [
            { kind: 'unavailable', reason: 'serialization omitted: bigint magnitude' },
            { kind: 'unavailable', reason: 'serialization omitted: bigint magnitude' },
            { kind: 'symbol', value: 'Symbol()' },
            { kind: 'unavailable', reason: 'serialization omitted: string-bytes' },
            { kind: 'unavailable', reason: 'serialization omitted: string-bytes' }
        ]);
        return scope.assert.collect();
    }),
    test('marks UTF-8 previews limited by operand storage rather than the string ceiling', function (scope) {
        scope.assert.deepEqual(
            serializeValueWithBudget('é猫', { ...defaultSerializationBudget, operandBytes: 114 }),
            { kind: 'string', value: 'é', truncation: { reason: 'serialized-bytes', budget: 3 } }
        );
        return scope.assert.collect();
    }),
    test('falls back to a safe error name and message when own fields are not strings', function (scope) {
        const input = Object.defineProperties(new Error('unused'), {
            message: { value: undefined },
            name: { value: 5 }
        });
        const error = createThrownErrorRecord(input);
        scope.assert.deepEqual([ error.name, error.message ], [ 'Error', '' ]);
        return scope.assert.collect();
    })
]);
