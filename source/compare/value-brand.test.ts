import { runInNewContext } from 'node:vm';
import { suite, table, test } from '@overkill-dev/test';
import {
    isAnyArrayBuffer,
    isDataView,
    isDate,
    isMap,
    isNodeBuffer,
    isRegExp,
    isSet,
    isSharedArrayBuffer,
    isWeakMap,
    isWeakSet
} from './value-brand.ts';

const brands = [
    { name: 'ArrayBuffer', matches: isAnyArrayBuffer, expression: 'new ArrayBuffer(2)' },
    { name: 'SharedArrayBuffer', matches: isSharedArrayBuffer, expression: 'new SharedArrayBuffer(2)' },
    { name: 'DataView', matches: isDataView, expression: 'new DataView(new ArrayBuffer(2))' },
    { name: 'Date', matches: isDate, expression: 'new Date(Number.NaN)' },
    { name: 'Map', matches: isMap, expression: 'new Map()' },
    { name: 'RegExp', matches: isRegExp, expression: '/test/u' },
    { name: 'Set', matches: isSet, expression: 'new Set()' },
    { name: 'WeakMap', matches: isWeakMap, expression: 'new WeakMap()' },
    { name: 'WeakSet', matches: isWeakSet, expression: 'new WeakSet()' }
] as const;

function extendedBuffer(): unknown {
    return Object.setPrototypeOf(Buffer.from([ 1 ]), Buffer.from([]));
}

export const testNode = suite('Value brands', [
    test('accepts a Node buffer', function (scope) {
        scope.assert.true(isNodeBuffer(Buffer.from([ 1 ])));
        return scope.assert.collect();
    }),
    test('accepts a buffer with a prototype derived from the Node buffer', function (scope) {
        scope.assert.true(isNodeBuffer(extendedBuffer()));
        return scope.assert.collect();
    }),
    test('rejects a byte array that is not a Node buffer', function (scope) {
        scope.assert.false(isNodeBuffer(Uint8Array.of(1)));
        return scope.assert.collect();
    }),
    table({
        title: 'accepts a value from another realm',
        cases: brands,
        caseTitle(brand) {
            return brand.name;
        },
        test(scope) {
            const brand = scope.parameters;
            const foreign: unknown = runInNewContext(brand.expression);
            scope.assert.true(brand.matches(foreign));
            return scope.assert.collect();
        }
    }),
    table({
        title: 'accepts a value without its original prototype',
        cases: brands,
        caseTitle(brand) {
            return brand.name;
        },
        test(scope) {
            const brand = scope.parameters;
            const detached: unknown = runInNewContext(`Object.setPrototypeOf(${brand.expression}, null)`);
            scope.assert.true(brand.matches(detached));
            return scope.assert.collect();
        }
    }),
    table({
        title: 'rejects an object that only claims the brand',
        cases: brands,
        caseTitle(brand) {
            return brand.name;
        },
        test(scope) {
            const brand = scope.parameters;
            const claimed: unknown = runInNewContext(
                `Object.create(${brand.name}.prototype, { [Symbol.toStringTag]: { value: '${brand.name}' } })`
            );
            scope.assert.false(brand.matches(claimed));
            return scope.assert.collect();
        }
    }),
    table({
        title: 'rejects a proxy around a branded value',
        cases: brands,
        caseTitle(brand) {
            return brand.name;
        },
        test(scope) {
            const brand = scope.parameters;
            const proxied: unknown = runInNewContext(`new Proxy(${brand.expression}, {})`);
            scope.assert.false(brand.matches(proxied));
            return scope.assert.collect();
        }
    }),
    test('rejects the RegExp prototype, which has pattern getters but no pattern', function (scope) {
        scope.assert.false(isRegExp(RegExp.prototype));
        return scope.assert.collect();
    }),
    test('accepts a DataView whose buffer was transferred away', function (scope) {
        const buffer = new ArrayBuffer(2);
        const view = new DataView(buffer);
        buffer.transfer();
        scope.assert.true(isDataView(view));
        return scope.assert.collect();
    }),
    test('counts shared memory as an array buffer', function (scope) {
        scope.assert.true(isAnyArrayBuffer(new SharedArrayBuffer(2)));
        return scope.assert.collect();
    }),
    test('separates shared memory from an ordinary array buffer', function (scope) {
        scope.assert.false(isSharedArrayBuffer(new ArrayBuffer(2)));
        return scope.assert.collect();
    })
]);
