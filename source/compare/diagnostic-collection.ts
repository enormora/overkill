import {
    diagnosticEntryBytes,
    diagnosticNodeBytes,
    maximumDiagnosticEntries,
    omitDiagnosticValue,
    type DiagnosticField,
    type DiagnosticLedger,
    type DiagnosticSelection,
    type DiagnosticVisitor
} from './diagnostic-projection.ts';
import type {
    SerializationTruncation,
    SerializedMapEntry,
    SerializedProperty,
    SerializedValue
} from './serialized-value-shape.ts';

const mapSize = Object.getOwnPropertyDescriptor(Map.prototype, 'size')?.get;
const setSize = Object.getOwnPropertyDescriptor(Set.prototype, 'size')?.get;
const mapEntries = Map.prototype.entries;
const setValues = Set.prototype.values;
const mapNext = mapEntries.call(new Map<unknown, unknown>()).next;
const setNext = setValues.call(new Set<unknown>()).next;
const mapChildrenPerEntry = 2;

type Entry<Value> = { readonly kind: 'entry'; readonly value: Value; } | { readonly kind: 'stop'; };
type Entries<Value> = { readonly entries: readonly Value[]; readonly truncation: SerializationTruncation | null; };
type EntryLimit = {
    readonly length: number;
    readonly reason: 'array-entries' | 'object-entries';
    readonly childrenPerEntry: number;
};

export type DiagnosticContainer = DiagnosticSelection & {
    readonly ledger: DiagnosticLedger;
    readonly visit: DiagnosticVisitor;
};

function chargeEntry(ledger: DiagnosticLedger, children: number): boolean {
    const required = { bytes: diagnosticEntryBytes + diagnosticNodeBytes * children, steps: 1 + children };
    return ledger.admit(required) && ledger.spend({ bytes: diagnosticEntryBytes, steps: 1 });
}

function collectEntries<Value>(
    ledger: DiagnosticLedger,
    length: number,
    children: number,
    read: (index: number) => Entry<Value>
): readonly Value[] {
    const entries: Value[] = [];
    for (let index = 0; index < length; index += 1) {
        if (!chargeEntry(ledger, children)) {
            break;
        }
        const entry = read(index);
        if (entry.kind === 'stop') {
            break;
        }
        entries.push(entry.value);
    }
    return entries;
}

function collect<Value>(
    ledger: DiagnosticLedger,
    request: EntryLimit,
    read: (index: number) => Entry<Value>
): Entries<Value> {
    const limit = request.reason === 'array-entries' ? ledger.budget.arrayEntries : ledger.budget.objectEntries;
    const entries = collectEntries(ledger, Math.min(request.length, limit), request.childrenPerEntry, read);
    const truncation = entries.length < request.length ? { reason: request.reason, budget: limit } : null;
    return { entries, truncation: ledger.exhausted() ?? truncation };
}

function childVisitor(
    container: DiagnosticContainer,
    fields: readonly DiagnosticField[]
): (value: unknown) => SerializedValue {
    return function visitChild(value) {
        return container.visit(value, { depth: container.depth + 1, fields });
    };
}

function propertyValue(
    descriptor: PropertyDescriptor,
    visit: (value: unknown) => SerializedValue
): SerializedValue {
    return Object.hasOwn(descriptor, 'value') ? visit(descriptor.value) : omitDiagnosticValue('accessor property');
}

export function projectArray(value: readonly unknown[], container: DiagnosticContainer): SerializedValue {
    const visit = childVisitor(container, container.fields);
    const result = collect<SerializedProperty>(container.ledger, {
        length: value.length,
        reason: 'array-entries',
        childrenPerEntry: 1
    }, function readIndex(index) {
        const descriptor = Object.getOwnPropertyDescriptor(value, index);
        const child: SerializedValue = descriptor === undefined
            ? { kind: 'unavailable', reason: 'array hole' }
            : propertyValue(descriptor, visit);
        return { kind: 'entry', value: { key: { kind: 'string', value: String(index) }, value: child } };
    });
    return { kind: 'array', length: value.length, ...result };
}

export function projectMap(value: ReadonlyMap<unknown, unknown>, container: DiagnosticContainer): SerializedValue {
    const size: unknown = mapSize?.call(value);
    if (typeof size !== 'number') {
        return omitDiagnosticValue('map size unavailable');
    }
    if (size > maximumDiagnosticEntries) {
        return {
            kind: 'map',
            size,
            entries: [],
            truncation: { reason: 'object-entries', budget: maximumDiagnosticEntries }
        };
    }
    const iterator = mapEntries.call(value);
    const visit = childVisitor(container, []);
    const result = collect<SerializedMapEntry>(container.ledger, {
        length: size,
        reason: 'object-entries',
        childrenPerEntry: mapChildrenPerEntry
    }, function readEntry() {
        const step: IteratorResult<[unknown, unknown], unknown> = mapNext.call(iterator);
        return step.done === true ? { kind: 'stop' } : {
            kind: 'entry',
            value: { key: visit(step.value[0]), value: visit(step.value[1]) }
        };
    });
    return { kind: 'map', size, ...result };
}

export function projectSet(value: ReadonlySet<unknown>, container: DiagnosticContainer): SerializedValue {
    const size: unknown = setSize?.call(value);
    if (typeof size !== 'number') {
        return omitDiagnosticValue('set size unavailable');
    }
    if (size > maximumDiagnosticEntries) {
        return {
            kind: 'set',
            size,
            values: [],
            truncation: { reason: 'object-entries', budget: maximumDiagnosticEntries }
        };
    }
    const iterator = setValues.call(value);
    const visit = childVisitor(container, []);
    const result = collect<SerializedValue>(container.ledger, {
        length: size,
        reason: 'object-entries',
        childrenPerEntry: 1
    }, function readEntry() {
        const step: IteratorResult<unknown, unknown> = setNext.call(iterator);
        return step.done === true ? { kind: 'stop' } : { kind: 'entry', value: visit(step.value) };
    });
    return { kind: 'set', size, values: result.entries, truncation: result.truncation };
}

export function projectKnownRecord(
    value: Readonly<Record<string, unknown>>,
    container: DiagnosticContainer
): SerializedValue {
    const { fields, ledger } = container;
    const result = collect<SerializedProperty>(ledger, {
        length: fields.length,
        reason: 'object-entries',
        childrenPerEntry: 1
    }, function readKnownField(index) {
        const field = fields[index];
        if (field === undefined) {
            return { kind: 'stop' };
        }
        const descriptor = Object.getOwnPropertyDescriptor(value, field.key);
        const preview: SerializedValue = descriptor === undefined
            ? { kind: 'undefined' }
            : propertyValue(descriptor, childVisitor(container, field.fields()));
        return { kind: 'entry', value: { key: { kind: 'string', value: field.key }, value: preview } };
    });
    return { kind: 'object', constructorName: 'Object', ...result };
}

export function projectErrorLinks(
    value: Readonly<Record<string, unknown>>,
    container: DiagnosticContainer
): readonly SerializedProperty[] {
    const entries: SerializedProperty[] = [];
    const visit = childVisitor(container, []);
    for (const key of [ 'cause', 'errors' ]) {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (descriptor !== undefined && chargeEntry(container.ledger, 1)) {
            entries.push({ key: { kind: 'string', value: key }, value: propertyValue(descriptor, visit) });
        }
    }
    return entries;
}
