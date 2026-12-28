type BrandCheck<Value> = (value: unknown) => value is Value;
type PrototypeMark = (prototype: unknown) => boolean;

function hasTag(name: string): PrototypeMark {
    return function carriesTag(prototype) {
        return Object.getOwnPropertyDescriptor(prototype, Symbol.toStringTag)?.value === name;
    };
}

function hasMethod(name: string): PrototypeMark {
    return function carriesMethod(prototype) {
        return Object.getOwnPropertyDescriptor(prototype, name) !== undefined;
    };
}

function inheritsMark(value: unknown, isMarked: PrototypeMark): boolean {
    let prototype: unknown = Object.getPrototypeOf(value);
    if (prototype === null) {
        return true;
    }
    while (prototype !== null) {
        if (isMarked(prototype)) {
            return true;
        }
        prototype = Object.getPrototypeOf(prototype);
    }
    return false;
}

function brandCheck<Value>(isMarked: PrototypeMark, hasBrand: BrandCheck<Value>): BrandCheck<Value> {
    function hasMarkedBrand(value: unknown): value is Value {
        return typeof value === 'object' && value !== null && inheritsMark(value, isMarked) && hasBrand(value);
    }
    return function carriesBrand(value): value is Value {
        try {
            return hasMarkedBrand(value);
        } catch {
            return false;
        }
    };
}

function readsGetter<Value>(prototype: Value, name: string): BrandCheck<Value> {
    const getter = Object.getOwnPropertyDescriptor(prototype, name)?.get;
    return function answersGetter(value): value is Value {
        return getter !== undefined && Reflect.apply(getter, value, []) !== undefined;
    };
}

function acceptsMethod<Value>(prototype: Value, name: string, parameters: readonly unknown[]): BrandCheck<Value> {
    const method: unknown = Object.getOwnPropertyDescriptor(prototype, name)?.value;
    return function answersMethod(value): value is Value {
        return typeof method === 'function' && Reflect.apply(method, value, parameters) !== undefined;
    };
}

const typedArrayPrototype: unknown = Object.getPrototypeOf(Uint8Array.prototype);

function constructsBuffers(prototype: unknown): boolean {
    const constructorValue: unknown = Object.getOwnPropertyDescriptor(prototype, 'constructor')?.value;
    return typeof constructorValue === 'function' &&
        Object.getOwnPropertyDescriptor(constructorValue, 'name')?.value === 'Buffer';
}

function extendsBuffer(value: ArrayBufferView): boolean {
    let prototype: unknown = Object.getPrototypeOf(value);
    while (prototype !== typedArrayPrototype && prototype !== null) {
        if (constructsBuffers(prototype)) {
            return true;
        }
        prototype = Object.getPrototypeOf(prototype);
    }
    return false;
}

export function isNodeBuffer(value: unknown): value is Uint8Array {
    return ArrayBuffer.isView(value) && extendsBuffer(value);
}

const absentKey = {};
const isArrayBuffer = brandCheck(hasTag('ArrayBuffer'), readsGetter(ArrayBuffer.prototype, 'byteLength'));

const matchesSharedMemory = typeof SharedArrayBuffer === 'undefined'
    ? null
    : brandCheck(hasTag('SharedArrayBuffer'), readsGetter(SharedArrayBuffer.prototype, 'byteLength'));

export function isSharedArrayBuffer(value: unknown): value is SharedArrayBuffer {
    return matchesSharedMemory?.(value) === true;
}

export function isAnyArrayBuffer(value: unknown): value is ArrayBufferLike {
    return isArrayBuffer(value) || isSharedArrayBuffer(value);
}

export const isDataView: BrandCheck<DataView> = brandCheck(
    hasTag('DataView'),
    readsGetter(DataView.prototype, 'buffer')
);
export const isDate: BrandCheck<Date> = brandCheck(hasMethod('getTime'), acceptsMethod(Date.prototype, 'getTime', []));
export const isMap: BrandCheck<ReadonlyMap<unknown, unknown>> = brandCheck(
    hasTag('Map'),
    readsGetter<ReadonlyMap<unknown, unknown>>(Map.prototype, 'size')
);
export const isRegExp: BrandCheck<RegExp> = brandCheck(hasMethod('exec'), readsGetter(RegExp.prototype, 'global'));
export const isSet: BrandCheck<ReadonlySet<unknown>> = brandCheck(
    hasTag('Set'),
    readsGetter<ReadonlySet<unknown>>(Set.prototype, 'size')
);
export const isWeakMap: BrandCheck<WeakMap<WeakKey, unknown>> = brandCheck(
    hasTag('WeakMap'),
    acceptsMethod<WeakMap<WeakKey, unknown>>(WeakMap.prototype, 'has', [ absentKey ])
);
export const isWeakSet: BrandCheck<WeakSet<WeakKey>> = brandCheck(
    hasTag('WeakSet'),
    acceptsMethod<WeakSet<WeakKey>>(WeakSet.prototype, 'has', [ absentKey ])
);
