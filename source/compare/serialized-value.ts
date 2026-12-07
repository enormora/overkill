import { types } from 'node:util';
import { previewDiagnosticText } from './diagnostic-text.ts';
import { currentSerializationBudget } from './serialization-context.ts';
import {
    defaultSerializationBudget,
    type SerializationBudget,
    type SerializationTruncation,
    type SerializedMapEntry,
    type SerializedProperty,
    type SerializedValue
} from './serialized-value-shape.ts';

export { defaultSerializationBudget };
export type {
    SerializationBudget,
    SerializationTruncation,
    SerializedMapEntry,
    SerializedProperty,
    SerializedPropertyKey,
    SerializedValue
} from './serialized-value-shape.ts';

const maximumDepth = 64;
const maximumSteps = 16_384;
const maximumEntries = 4096;
const maximumTextBytes = 65_536;
const maximumOperandBytes = 4_194_304;
const maximumBigInt = 1n << 4096n;

const mapSize = Object.getOwnPropertyDescriptor(Map.prototype, 'size')?.get;
const setSize = Object.getOwnPropertyDescriptor(Set.prototype, 'size')?.get;
const mapEntries = Map.prototype.entries;
const setValues = Set.prototype.values;
const mapNext = new Map().entries().next;
const setNext = new Set().values().next;
const symbolDescription = Object.getOwnPropertyDescriptor(Symbol.prototype, 'description')?.get;
const patternSource = Object.getOwnPropertyDescriptor(RegExp.prototype, 'source')?.get;
const patternFlags = [
    [ 'hasIndices', 'd' ], [ 'global', 'g' ], [ 'ignoreCase', 'i' ], [ 'multiline', 'm' ],
    [ 'dotAll', 's' ], [ 'unicode', 'u' ], [ 'unicodeSets', 'v' ], [ 'sticky', 'y' ]
].map(([ name, flag ]) => ({ flag, read: Object.getOwnPropertyDescriptor(RegExp.prototype, name ?? '')?.get }));

const typedArrayPrototype: object = Object.getPrototypeOf(Uint8Array.prototype);

function readIntrinsic(prototype: object, key: PropertyKey, value: unknown): unknown {
    return Object.getOwnPropertyDescriptor(prototype, key)?.get?.call(value);
}

function omission(reason: string): SerializedValue {
    return { kind: 'unavailable', reason: `serialization omitted: ${reason}` };
}

function dataDescriptor(value: object, key: PropertyKey): PropertyDescriptor | null {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor !== undefined && Object.hasOwn(descriptor, 'value') ? descriptor : null;
}

function safeErrorName(value: object): string {
    const name: unknown = dataDescriptor(value, 'name')?.value;
    if (typeof name === 'string') {
        return name;
    }
    let prototype: unknown = Object.getPrototypeOf(value);
    for (let depth = 0; depth < maximumDepth; depth += 1) {
        if (prototype === null || typeof prototype !== 'object' || types.isProxy(prototype)) {
            break;
        }
        const descriptor = Object.getOwnPropertyDescriptor(prototype, 'name');
        if (descriptor !== undefined) {
            return typeof descriptor.value === 'string' ? descriptor.value : 'Error';
        }
        prototype = Object.getPrototypeOf(prototype);
    }
    return 'Error';
}

export function readDiagnosticError(value: unknown): { readonly name: string; readonly message: string; readonly stack: string | null; } | null {
    if (!types.isNativeError(value) || types.isProxy(value)) {
        return null;
    }
    const message: unknown = dataDescriptor(value, 'message')?.value;
    const stack: unknown = dataDescriptor(value, 'stack')?.value;
    return {
        name: safeErrorName(value),
        message: typeof message === 'string' ? message : '',
        stack: typeof stack === 'string' ? stack : null
    };
}

function boundedLimit(value: number, ceiling: number): number {
    return Number.isSafeInteger(value) ? Math.max(0, Math.min(value, ceiling)) : ceiling;
}

function resolveBudget(budget: SerializationBudget): SerializationBudget {
    return {
        arrayEntries: boundedLimit(budget.arrayEntries, maximumEntries),
        depth: boundedLimit(budget.depth, maximumDepth),
        objectEntries: boundedLimit(budget.objectEntries, maximumEntries),
        operandBytes: boundedLimit(budget.operandBytes, maximumOperandBytes),
        stringBytes: boundedLimit(budget.stringBytes, maximumTextBytes),
        visitedNodes: boundedLimit(budget.visitedNodes, maximumSteps)
    };
}

function serializeNumber(value: number): SerializedValue {
    if (Object.is(value, -0)) {
        return { kind: 'number', value: '-0' };
    }
    if (!Number.isFinite(value)) {
        return { kind: 'number', value: Number.isNaN(value) ? 'NaN' : value < 0 ? '-Infinity' : 'Infinity' };
    }
    return { kind: 'number', value };
}

type Entry<Value> = { readonly kind: 'entry'; readonly value: Value; } | { readonly kind: 'stop'; };
type Entries<Value> = { readonly entries: readonly Value[]; readonly truncation: SerializationTruncation | null; };

function buildProjection(budget: SerializationBudget, rootKeys: readonly string[]): (value: unknown) => SerializedValue {
    const seen = new WeakMap<object, number>();
    let reference = 1;
    let remainingSteps = budget.visitedNodes;
    let remainingBytes = budget.operandBytes;
    let exhausted: SerializationTruncation | null = null;

    function canSpend(bytes: number, steps: number): boolean {
        if (exhausted !== null) {
            return false;
        }
        if (steps > remainingSteps) {
            exhausted = { reason: 'visited-nodes', budget: budget.visitedNodes };
            return false;
        }
        if (bytes > remainingBytes) {
            exhausted = { reason: 'serialized-bytes', budget: budget.operandBytes };
            return false;
        }
        return true;
    }

    function spend(bytes: number, steps: number): boolean {
        if (!canSpend(bytes, steps)) {
            return false;
        }
        remainingSteps -= steps;
        remainingBytes -= bytes;
        return true;
    }

    function budgetOmission(): SerializedValue {
        return exhausted === null ? omission('budget') : omission(`${exhausted.reason} (${exhausted.budget})`);
    }

    function text(input: string): { readonly text: string; readonly truncation: SerializationTruncation | null; } {
        const room = Math.floor(remainingBytes / 6);
        const limit = Math.min(budget.stringBytes, room);
        const preview = previewDiagnosticText(input, limit);
        const encodedBytes = Buffer.byteLength(JSON.stringify(preview.text)) - 2;
        spend(encodedBytes, 0);
        const reason = room < budget.stringBytes ? 'serialized-bytes' : 'string-bytes';
        return { text: preview.text, truncation: preview.truncated ? { reason, budget: limit } : null };
    }

    function collect<Value>(
        length: number,
        reason: 'array-entries' | 'object-entries',
        childrenPerEntry: number,
        read: (index: number) => Entry<Value>
    ): Entries<Value> {
        const limit = reason === 'array-entries' ? budget.arrayEntries : budget.objectEntries;
        const entries: Value[] = [];
        for (let index = 0; index < Math.min(length, limit); index += 1) {
            if (!canSpend(40 + 96 * childrenPerEntry, 1 + childrenPerEntry)) {
                break;
            }
            spend(40, 1);
            const entry = read(index);
            if (entry.kind === 'stop') {
                break;
            }
            entries.push(entry.value);
        }
        return { entries, truncation: exhausted ?? (entries.length < length ? { reason, budget: limit } : null) };
    }

    function array(value: readonly unknown[], depth: number): SerializedValue {
        const result = collect<SerializedProperty>(value.length, 'array-entries', 1, function readIndex(index) {
            const descriptor = Object.getOwnPropertyDescriptor(value, index);
            const child = descriptor === undefined
                ? { kind: 'unavailable', reason: 'array hole' } as const
                : Object.hasOwn(descriptor, 'value')
                    ? visit(descriptor.value, depth + 1)
                    : omission('accessor property');
            return { kind: 'entry', value: { key: { kind: 'string', value: String(index) }, value: child } };
        });
        return { kind: 'array', length: value.length, ...result };
    }

    function map(value: ReadonlyMap<unknown, unknown>, depth: number): SerializedValue {
        const size: unknown = mapSize?.call(value);
        if (typeof size !== 'number') {
            return omission('map size unavailable');
        }
        if (size > maximumEntries) {
            return { kind: 'map', size, entries: [], truncation: { reason: 'object-entries', budget: maximumEntries } };
        }
        const iterator = mapEntries.call(value);
        const result = collect<SerializedMapEntry>(size, 'object-entries', 2, function readEntry() {
            const step: IteratorResult<[unknown, unknown], unknown> = mapNext.call(iterator);
            if (step.done === true) {
                return { kind: 'stop' };
            }
            const key = visit(step.value[0], depth + 1);
            return { kind: 'entry', value: { key, value: visit(step.value[1], depth + 1) } };
        });
        return { kind: 'map', size, ...result };
    }

    function set(value: ReadonlySet<unknown>, depth: number): SerializedValue {
        const size: unknown = setSize?.call(value);
        if (typeof size !== 'number') {
            return omission('set size unavailable');
        }
        if (size > maximumEntries) {
            return { kind: 'set', size, values: [], truncation: { reason: 'object-entries', budget: maximumEntries } };
        }
        const resultIterator = setValues.call(value);
        const result = collect<SerializedValue>(size, 'object-entries', 1, function readEntry() {
            const step: IteratorResult<unknown, unknown> = setNext.call(resultIterator);
            return step.done === true ? { kind: 'stop' } : { kind: 'entry', value: visit(step.value, depth + 1) };
        });
        return { kind: 'set', size, values: result.entries, truncation: result.truncation };
    }

    function error(value: object, depth: number): SerializedValue {
        const fields = readDiagnosticError(value);
        if (fields === null) {
            return omission('error fields unavailable');
        }
        const name = text(fields.name);
        const message = text(fields.message);
        const entries: SerializedProperty[] = [];
        for (const key of [ 'cause', 'errors' ]) {
            if (!spend(40, 1)) {
                break;
            }
            const descriptor = Object.getOwnPropertyDescriptor(value, key);
            if (descriptor !== undefined) {
                entries.push({
                    key: { kind: 'string', value: key },
                    value: Object.hasOwn(descriptor, 'value') ? visit(descriptor.value, depth + 1) : omission('error accessor')
                });
            }
        }
        return { kind: 'error', name: name.text, message: message.text, entries, truncation: exhausted ?? name.truncation ?? message.truncation };
    }

    function binary(value: unknown): SerializedValue | null {
        const isBuffer = types.isAnyArrayBuffer(value);
        const isView = types.isDataView(value);
        if (!isBuffer && !isView && !types.isTypedArray(value)) {
            return null;
        }
        const prototype = isView ? DataView.prototype : typedArrayPrototype;
        const buffer: unknown = isBuffer ? value : readIntrinsic(prototype, 'buffer', value);
        const offset: unknown = isBuffer ? 0 : readIntrinsic(prototype, 'byteOffset', value);
        const byteLength: unknown = isBuffer
            ? types.isSharedArrayBuffer(value)
                ? readIntrinsic(SharedArrayBuffer.prototype, 'byteLength', value)
                : readIntrinsic(ArrayBuffer.prototype, 'byteLength', value)
            : readIntrinsic(prototype, 'byteLength', value);
        if (!types.isAnyArrayBuffer(buffer) || typeof offset !== 'number' || typeof byteLength !== 'number') {
            return omission('byte view unavailable');
        }
        const visibleLength = Math.min(byteLength, budget.arrayEntries, remainingSteps, Math.floor(remainingBytes / 4));
        const bytes = Array.from(new Uint8Array(buffer, offset, visibleLength));
        spend(visibleLength * 4, visibleLength);
        const reason: SerializationTruncation['reason'] = visibleLength === budget.arrayEntries ? 'array-entries'
            : remainingSteps === 0 ? 'visited-nodes' : 'serialized-bytes';
        const fields = { byteLength, bytes, truncation: visibleLength === byteLength ? null : { reason, budget: visibleLength } } as const;
        if (isBuffer || isView) {
            return { ...fields, kind: isBuffer ? 'array-buffer' : 'data-view' };
        }
        const name = readIntrinsic(typedArrayPrototype, Symbol.toStringTag, value);
        const length = readIntrinsic(typedArrayPrototype, 'length', value);
        return {
            ...fields, kind: 'typed-array', constructorName: Buffer.isBuffer(value) ? 'Buffer' : typeof name === 'string' ? name : 'TypedArray',
            length: typeof length === 'number' ? length : byteLength
        };
    }

    function knownRecord(value: object, depth: number): SerializedValue {
        const projected = collect<SerializedProperty>(rootKeys.length, 'object-entries', 1, function readKnownField(index) {
            const key = rootKeys[index];
            if (key === undefined) {
                return { kind: 'stop' };
            }
            const descriptor = Object.getOwnPropertyDescriptor(value, key);
            return {
                kind: 'entry',
                value: {
                    key: { kind: 'string', value: key },
                    value: descriptor === undefined ? { kind: 'undefined' } : Object.hasOwn(descriptor, 'value')
                        ? visit(descriptor.value, depth + 1)
                        : omission('accessor property')
                }
            };
        });
        return { kind: 'object', constructorName: 'Object', ...projected };
    }

    function object(value: object, depth: number): SerializedValue {
        if (types.isProxy(value)) {
            return omission('proxy');
        }
        const previous = seen.get(value);
        if (previous !== undefined) {
            return { kind: 'circular', reference: previous };
        }
        seen.set(value, reference);
        reference += 1;
        if (typeof value === 'function') {
            const name: unknown = dataDescriptor(value, 'name')?.value;
            const preview = typeof name === 'string' && name !== '' ? text(name) : null;
            return preview?.truncation ? omission(preview.truncation.reason)
                : { kind: 'function', id: reference - 1, name: preview?.text ?? null };
        }
        if (Array.isArray(value)) {
            return array(value, depth);
        }
        if (types.isMap(value)) {
            return map(value, depth);
        }
        if (types.isSet(value)) {
            return set(value, depth);
        }
        if (types.isNativeError(value)) {
            return error(value, depth);
        }
        if (types.isDate(value)) {
            const time = Date.prototype.getTime.call(value);
            return { kind: 'date', value: Number.isNaN(time) ? null : Date.prototype.toISOString.call(value) };
        }
        if (types.isRegExp(value)) {
            const source: unknown = patternSource?.call(value);
            const preview = text(typeof source === 'string' ? source : '');
            if (preview.truncation !== null) {
                return omission(preview.truncation.reason);
            }
            const flags = patternFlags.map(({ flag, read }) => read?.call(value) === true ? flag : '').join('');
            return { kind: 'regexp', source: preview.text, flags };
        }
        if (types.isPromise(value) || types.isWeakMap(value) || types.isWeakSet(value)) {
            return { kind: 'opaque', type: types.isPromise(value) ? 'promise' : types.isWeakMap(value) ? 'weak-map' : 'weak-set' };
        }
        return binary(value) ?? (depth === 0 && rootKeys.length > 0 ? knownRecord(value, depth) : omission('arbitrary object properties'));
    }

    function visit(value: unknown, depth: number): SerializedValue {
        if (!spend(96, 1)) {
            return budgetOmission();
        }
        if (depth > budget.depth) {
            return omission(`depth (${budget.depth})`);
        }
        if (value === null || value === undefined) {
            return { kind: value === null ? 'null' : 'undefined' };
        }
        if (typeof value === 'boolean') {
            return { kind: 'boolean', value };
        }
        if (typeof value === 'number') {
            return serializeNumber(value);
        }
        if (typeof value === 'bigint') {
            if (value >= maximumBigInt || value <= -maximumBigInt) {
                return omission('bigint magnitude');
            }
            const preview = text(String(value));
            return preview.truncation ? omission(preview.truncation.reason) : { kind: 'bigint', value: preview.text };
        }
        if (typeof value === 'string') {
            const preview = text(value);
            return { kind: 'string', value: preview.text, truncation: preview.truncation };
        }
        if (typeof value === 'symbol') {
            const global = Symbol.keyFor(value);
            const description: unknown = global ?? symbolDescription?.call(value);
            const preview = text(typeof description === 'string' ? description : '');
            return preview.truncation ? omission(preview.truncation.reason)
                : { kind: 'symbol', value: `${global === undefined ? 'Symbol' : 'Symbol.for'}(${preview.text})` };
        }
        try {
            return object(value, depth);
        } catch {
            return omission('intrinsic value unavailable');
        }
    }

    return function project(value) {
        return visit(value, 0);
    };
}

export function serializeValueWithBudget(value: unknown, budget: SerializationBudget): SerializedValue {
    return buildProjection(resolveBudget(budget), [])(value);
}

export function serializeValue(value: unknown): SerializedValue {
    return serializeValueWithBudget(value, currentSerializationBudget());
}

export function serializeDiagnosticFields(value: unknown, keys: readonly string[]): SerializedValue {
    return buildProjection(resolveBudget(currentSerializationBudget()), keys)(value);
}
