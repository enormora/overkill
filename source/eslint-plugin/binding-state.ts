import type { TSESLint, TSESTree as Tree } from '@typescript-eslint/utils';
import { type BindingOrigin, coversOrigin, sameOrigin } from './binding-origin.ts';
import type { OperandIdentity, OperandSlot } from './operand-identity.ts';

export type Variable = TSESLint.Scope.Variable;
export type Allocation = Tree.ArrayExpression | Tree.ObjectExpression;
type StaticKey = { readonly kind: 'key'; readonly key: string; };
type LocalObject = { readonly kind: 'object'; readonly allocation: Allocation; };
type OriginValue = { readonly kind: 'origin'; readonly origin: BindingOrigin; };
type PossibleObjects = { readonly kind: 'possible-objects'; readonly allocations: ReadonlySet<Allocation>; };
type Scalar = LocalObject | OriginValue | PossibleObjects | StaticKey;
type Alternatives = { readonly kind: 'alternatives'; readonly values: readonly Scalar[]; };
type Value = Alternatives | Scalar;

export function alternatives(value: Value | undefined): readonly Scalar[] {
    if (value === undefined) {
        return [];
    }
    return value.kind === 'alternatives' ? value.values : [ value ];
}

export type BindingValues<Key> = ReadonlyMap<Key, Value> & {
    readonly store: (key: Key, value: Value | undefined) => void;
};

export function bindingValues<Key>(entries: ReadonlyMap<Key, Value>): BindingValues<Key> {
    const values = new Map(entries);
    return Object.assign(values, {
        store(key: Key, value: Value | undefined) {
            if (value === undefined) {
                values.delete(key);
            } else {
                values.set(key, value);
            }
        }
    });
}

export type OperandSlots = (allocation: Allocation, key: string) => OperandSlot;

export function operandSlots(): OperandSlots {
    const allocations = new Map<Allocation, Map<string, OperandSlot>>();
    return function fieldSlot(allocation, key) {
        const fields = allocations.get(allocation) ?? new Map<string, OperandSlot>();
        const slot = fields.get(key) ?? Symbol('operand field');
        fields.set(key, slot);
        allocations.set(allocation, fields);
        return slot;
    };
}

export type OperandFacts = {
    readonly identity: OperandIdentity;
    readonly field: OperandSlots;
    readonly keys: ReadonlyMap<Allocation, ReadonlySet<string>>;
    readonly replaceFields: (allocation: Allocation, fields: ReadonlySet<string>) => void;
    readonly forgetFields: (allocation: Allocation) => void;
    readonly writes: readonly BindingOrigin[];
    readonly trackAnnotations: boolean;
    readonly writeOrigin: (origin: BindingOrigin) => void;
    readonly liveImports: ReadonlySet<Variable>;
};

export type State = {
    readonly operands: OperandFacts | null;
    readonly trackAlternatives: boolean;
    readonly trackOwnership: boolean;
    readonly bindings: BindingValues<Variable>;
    readonly expressions: BindingValues<Readonly<Tree.Node>>;
    readonly objects: ReadonlyMap<Allocation, BindingValues<string>>;
    readonly setObject: (allocation: Allocation, properties: BindingValues<string>) => void;
    readonly deleteObject: (allocation: Allocation) => void;
};

export function emptyState(trackAlternatives: boolean, operands: OperandFacts | null, trackOwnership: boolean): State {
    const objects = new Map<Allocation, BindingValues<string>>();
    return {
        trackAlternatives,
        trackOwnership,
        operands,
        bindings: bindingValues(new Map()),
        expressions: bindingValues(new Map()),
        objects,
        setObject(allocation, properties) {
            objects.set(allocation, properties);
        },
        deleteObject(allocation) {
            objects.delete(allocation);
            operands?.forgetFields(allocation);
        }
    };
}

export function originValue(root: BindingOrigin['root'], path: readonly string[]): Value {
    return { kind: 'origin', origin: { root, path, builderOnly: false, preboundOperands: false, annotation: null } };
}

function sameAllocations(left: PossibleObjects, right: PossibleObjects): boolean {
    return left.allocations.size === right.allocations.size && left.allocations.isSubsetOf(right.allocations);
}

function sameLocalValue(left: LocalObject | StaticKey, right: Value): boolean {
    if (left.kind === 'object') {
        return right.kind === 'object' && left.allocation === right.allocation;
    }
    return right.kind === 'key' && left.key === right.key;
}

function sameScalar(left: Scalar, right: Value): boolean {
    if (left.kind === 'origin') {
        return right.kind === 'origin' && sameOrigin(left.origin, right.origin);
    }
    if (left.kind === 'possible-objects') {
        return right.kind === 'possible-objects' && sameAllocations(left, right);
    }
    return sameLocalValue(left, right);
}

function sameAlternatives(left: Alternatives, right: Alternatives): boolean {
    return left.values.length === right.values.length && left.values.every(function (value) {
        return right.values.some(function (other) {
            return sameScalar(value, other);
        });
    });
}

export function sameValue(left: Value, right: Value): boolean {
    if (left === right) {
        return true;
    }
    return left.kind === 'alternatives'
        ? right.kind === 'alternatives' && sameAlternatives(left, right)
        : sameScalar(left, right);
}

export function possibleValues(values: readonly (Value | undefined)[]): Value | undefined {
    const unique: Scalar[] = [];
    for (const value of values.flatMap(alternatives)) {
        if (
            unique.every(function (other) {
                return !sameValue(value, other);
            })
        ) {
            unique.push(value);
        }
    }
    return unique.length === 0 ? undefined : { kind: 'alternatives', values: unique };
}

export function allocationsOf(value: Value | undefined): Iterable<Allocation> {
    if (value === undefined) {
        return [];
    }
    if (value.kind === 'object') {
        return [ value.allocation ];
    }
    if (value.kind === 'possible-objects') {
        return value.allocations;
    }
    return value.kind === 'alternatives'
        ? value.values.flatMap(function (item) {
            return Array.from(allocationsOf(item));
        })
        : [];
}

function possibleObjects(values: Iterable<Value | undefined>): Value | undefined {
    const allocations = new Set<Allocation>();
    for (const value of values) {
        for (const allocation of allocationsOf(value)) {
            allocations.add(allocation);
        }
    }
    return allocations.size === 0 ? undefined : { kind: 'possible-objects', allocations };
}

function mergeValue(
    first: Value | undefined,
    second: Value | undefined,
    trackAlternatives: boolean
): Value | undefined {
    if (first !== undefined && second !== undefined && sameValue(first, second)) {
        return first;
    }
    return trackAlternatives ? possibleValues([ first, second ]) : possibleObjects([ first, second ]);
}

function mergeValues<Key>(
    left: ReadonlyMap<Key, Value>,
    right: ReadonlyMap<Key, Value>,
    trackAlternatives: boolean
): BindingValues<Key> {
    const merged = bindingValues<Key>(new Map());
    const keys = new Set([ ...left.keys(), ...right.keys() ]);
    for (const key of keys) {
        const first = left.get(key);
        const second = right.get(key);
        merged.store(key, mergeValue(first, second, trackAlternatives));
    }
    return merged;
}

function mergeFields(
    first: ReadonlyMap<string, Value> | undefined,
    second: ReadonlyMap<string, Value> | undefined,
    trackAlternatives: boolean
): BindingValues<string> | null {
    if (!trackAlternatives && (first === undefined || second === undefined)) {
        return null;
    }
    return mergeValues(first ?? new Map(), second ?? new Map(), trackAlternatives);
}

function mergeAllocations(left: State, right: State, result: State): void {
    const { trackAlternatives } = left;
    const allocations = new Set([ ...left.objects.keys(), ...right.objects.keys() ]);
    for (const allocation of allocations) {
        const fields = mergeFields(left.objects.get(allocation), right.objects.get(allocation), trackAlternatives);
        if (fields !== null) {
            result.setObject(allocation, fields);
        }
    }
}

type OperandSnapshot = {
    readonly keys: ReadonlyMap<Allocation, ReadonlySet<string>>;
    readonly writes: readonly BindingOrigin[];
    readonly trackAnnotations: boolean;
};

export function operandFacts(
    field: OperandSlots,
    identity: OperandIdentity,
    liveImports: ReadonlySet<Variable>,
    snapshot: OperandSnapshot
): OperandFacts {
    const keys = new Map(snapshot.keys);
    const writes = snapshot.writes.slice();

    function forgetFields(allocation: Allocation): void {
        const fields = keys.get(allocation) ?? [];
        for (const key of fields) {
            identity.forget(field(allocation, key));
        }
        keys.delete(allocation);
    }

    return {
        field,
        identity,
        keys,
        writes,
        liveImports,
        trackAnnotations: snapshot.trackAnnotations,
        forgetFields,
        replaceFields(allocation, fields) {
            forgetFields(allocation);
            keys.set(allocation, fields);
        },
        writeOrigin(origin) {
            const covered = writes.some(function (write) {
                return coversOrigin(write, origin);
            });
            if (!covered) {
                const entries = writes.entries().toArray().toReversed();
                for (const [ index, write ] of entries) {
                    if (coversOrigin(origin, write)) {
                        writes.splice(index, 1);
                    }
                }
                writes.push(origin);
            }
        }
    };
}

function joinOperands(left: OperandFacts | null, right: OperandFacts | null): OperandFacts | null {
    if (left === null || right === null) {
        return null;
    }
    const identity = left.identity.join(right.identity);
    const keys = new Map<Allocation, ReadonlySet<string>>();
    left.keys.forEach(function (fields, allocation) {
        const shared = new Set(
            Array.from(fields).filter(function (key) {
                return identity.has(left.field(allocation, key));
            })
        );
        if (shared.size > 0) {
            keys.set(allocation, shared);
        }
    });
    const result = operandFacts(left.field, identity, left.liveImports, {
        keys,
        writes: left.writes,
        trackAnnotations: left.trackAnnotations
    });
    right.writes.forEach(result.writeOrigin);
    return result;
}

export function joinStates(left: State, right: State): State {
    const { trackAlternatives } = left;
    const result = emptyState(trackAlternatives, joinOperands(left.operands, right.operands), left.trackOwnership);
    mergeAllocations(left, right, result);
    mergeValues(left.bindings, right.bindings, trackAlternatives).forEach(function (value, variable) {
        result.bindings.store(variable, value);
    });
    mergeValues(left.expressions, right.expressions, trackAlternatives).forEach(function (value, node) {
        result.expressions.store(node, value);
    });
    return result;
}

function copyOperandFacts(operands: OperandFacts | null): OperandFacts | null {
    if (operands === null) {
        return null;
    }
    return operandFacts(operands.field, operands.identity.copy(), operands.liveImports, operands);
}

export function copyState(state: State): State {
    const result = emptyState(state.trackAlternatives, copyOperandFacts(state.operands), state.trackOwnership);
    for (const [ variable, value ] of state.bindings) {
        result.bindings.store(variable, value);
    }
    for (const [ node, value ] of state.expressions) {
        result.expressions.store(node, value);
    }
    for (const [ allocation, properties ] of state.objects) {
        result.setObject(allocation, bindingValues(properties));
    }
    return result;
}

function sameValues<Key>(left: ReadonlyMap<Key, Value>, right: ReadonlyMap<Key, Value>): boolean {
    return left.size === right.size && Array.from(left).every(function ([ key, value ]) {
        const other = right.get(key);
        return other !== undefined && sameValue(value, other);
    });
}

function sameWrites(left: readonly BindingOrigin[], right: readonly BindingOrigin[]): boolean {
    return left.length === right.length && left.every(function (origin) {
        return right.some(function (write) {
            return coversOrigin(write, origin) && coversOrigin(origin, write);
        });
    });
}

function sameOperandFacts(left: OperandFacts | null, right: OperandFacts | null): boolean {
    return left === null || right === null ||
        left.identity.sameFacts(right.identity) && sameWrites(left.writes, right.writes);
}

export function sameState(left: State, right: State): boolean {
    return sameOperandFacts(left.operands, right.operands) && sameValues(left.bindings, right.bindings) &&
        sameValues(left.expressions, right.expressions) &&
        left.objects.size === right.objects.size &&
        Array.from(left.objects).every(function ([ allocation, properties ]) {
            const other = right.objects.get(allocation);
            return other !== undefined && sameValues(properties, other);
        });
}

function possibleProperty(state: State, value: Value | undefined, key: string | undefined): Value | undefined {
    const properties = Array.from(allocationsOf(value)).flatMap(function (allocation) {
        const fields = state.objects.get(allocation);
        return key === undefined ? Array.from(fields?.values() ?? []) : [ fields?.get(key) ];
    });
    return possibleObjects(properties);
}

const maximumAlternativePathLength = 3;

function readOriginProperty(state: State, receiver: BindingOrigin, key: string): Value | undefined {
    const origin = { ...receiver, path: [ ...receiver.path, key ] };
    const written = state.operands?.writes.some(function (write) {
        return coversOrigin(write, origin);
    }) === true;
    return written ? undefined : { kind: 'origin', origin };
}

function originProperty(state: State, origin: BindingOrigin, key: string): Value | undefined {
    if (state.trackAlternatives && origin.path.length >= maximumAlternativePathLength) {
        return state.trackOwnership ? originValue(origin.root, origin.path) : undefined;
    }
    return readOriginProperty(state, origin, key);
}

function ownProperty(state: State, allocation: Allocation, key: string): Value | undefined {
    return state.objects.get(allocation)?.get(key);
}

export function propertyOf(state: State, value: Value | undefined, key: string | undefined): Value | undefined {
    if (key === undefined || value === undefined) {
        return possibleProperty(state, value, key);
    }
    if (value.kind === 'alternatives') {
        return possibleValues(value.values.map(function (item) {
            return propertyOf(state, item, key);
        }));
    }
    if (value.kind === 'origin') {
        return originProperty(state, value.origin, key);
    }
    return value.kind === 'object'
        ? ownProperty(state, value.allocation, key)
        : possibleProperty(state, value, key);
}

export function forgetObject(state: State, value: Value | undefined): void {
    for (const allocation of allocationsOf(value)) {
        const properties = state.objects.get(allocation);
        state.deleteObject(allocation);
        const fields = properties?.values() ?? [];
        for (const property of fields) {
            forgetObject(state, property);
        }
    }
}

export type { Value };
