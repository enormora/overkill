import { type DiagnosticLedger, omitDiagnosticValue, readOwnDiagnosticValue } from './diagnostic-projection.ts';
import type { SerializationTruncation, SerializedBytes, SerializedValue } from './serialized-value-shape.ts';
import { isAnyArrayBuffer, isDataView, isSharedArrayBuffer } from './value-brand.ts';

const maximumEncodedByteWidth = 4;
const typedArrayPrototype: unknown = Object.getPrototypeOf(Uint8Array.prototype);

type ByteView = {
    readonly buffer: ArrayBufferLike;
    readonly offset: number;
    readonly length: number;
};

function readIntrinsic(prototype: unknown, key: PropertyKey, value: unknown): unknown {
    if (prototype === null || typeof prototype !== 'object') {
        return undefined;
    }
    return Object.getOwnPropertyDescriptor(prototype, key)?.get?.call(value);
}

function bufferView(value: ArrayBufferLike): ByteView | null {
    const prototype = isSharedArrayBuffer(value) ? SharedArrayBuffer.prototype : ArrayBuffer.prototype;
    const length = readIntrinsic(prototype, 'byteLength', value);
    return typeof length === 'number' ? { buffer: value, offset: 0, length } : null;
}

function viewFields(value: ArrayBufferView, prototype: unknown): ByteView | null {
    const buffer = readIntrinsic(prototype, 'buffer', value);
    const offset = readIntrinsic(prototype, 'byteOffset', value);
    const length = readIntrinsic(prototype, 'byteLength', value);
    return typeof offset === 'number' && typeof length === 'number' && isAnyArrayBuffer(buffer)
        ? { buffer, offset, length }
        : null;
}

function truncatedBytes(length: number, ledger: DiagnosticLedger): SerializationTruncation {
    if (length === ledger.budget.arrayEntries) {
        return { reason: 'array-entries', budget: length };
    }
    return { reason: ledger.remaining().steps === 0 ? 'visited-nodes' : 'serialized-bytes', budget: length };
}

function projectBytes(view: ByteView, ledger: DiagnosticLedger): SerializedBytes {
    const capacity = ledger.remaining();
    const length = Math.min(
        view.length,
        ledger.budget.arrayEntries,
        capacity.steps,
        Math.floor(capacity.bytes / maximumEncodedByteWidth)
    );
    const bytes = Array.from(new Uint8Array(view.buffer, view.offset, length));
    ledger.spend({ bytes: length * maximumEncodedByteWidth, steps: length });
    return {
        byteLength: view.length,
        bytes,
        truncation: length === view.length ? null : truncatedBytes(length, ledger)
    };
}

function extendsBuffer(value: ArrayBufferView): boolean {
    let prototype: unknown = Object.getPrototypeOf(value);
    while (prototype !== typedArrayPrototype && prototype !== null) {
        if (readOwnDiagnosticValue(readOwnDiagnosticValue(prototype, 'constructor'), 'name') === 'Buffer') {
            return true;
        }
        prototype = Object.getPrototypeOf(prototype);
    }
    return false;
}

function typedArrayName(value: ArrayBufferView, prototype: unknown): string {
    if (extendsBuffer(value)) {
        return 'Buffer';
    }
    const name = readIntrinsic(prototype, Symbol.toStringTag, value);
    return typeof name === 'string' ? name : 'TypedArray';
}

function projectTypedArray(value: Readonly<ArrayBufferView>, ledger: DiagnosticLedger): SerializedValue {
    const view = viewFields(value, typedArrayPrototype);
    if (view === null) {
        return omitDiagnosticValue('byte view unavailable');
    }
    const length = readIntrinsic(typedArrayPrototype, 'length', value);
    return {
        kind: 'typed-array',
        ...projectBytes(view, ledger),
        constructorName: typedArrayName(value, typedArrayPrototype),
        length: typeof length === 'number' ? length : view.length
    };
}

function projectView(value: Readonly<ArrayBufferView>, ledger: DiagnosticLedger): SerializedValue {
    if (!isDataView(value)) {
        return projectTypedArray(value, ledger);
    }
    const view = viewFields(value, DataView.prototype);
    return view === null
        ? omitDiagnosticValue('byte view unavailable')
        : { kind: 'data-view', ...projectBytes(view, ledger) };
}

export function projectBinary(value: unknown, ledger: DiagnosticLedger): SerializedValue | null {
    if (isAnyArrayBuffer(value)) {
        const view = bufferView(value);
        return view === null
            ? omitDiagnosticValue('byte view unavailable')
            : { kind: 'array-buffer', ...projectBytes(view, ledger) };
    }
    return ArrayBuffer.isView(value) ? projectView(value, ledger) : null;
}
