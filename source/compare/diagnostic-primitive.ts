import {
    omitDiagnosticValue,
    projectDiagnosticText,
    type DiagnosticLedger
} from './diagnostic-projection.ts';
import type { SerializedValue } from './serialized-value-shape.ts';

const bigintPowerBase = 2n;
const maximumBigIntBits = 4096n;
const maximumBigInt = bigintPowerBase ** maximumBigIntBits;
const symbolDescription = Object.getOwnPropertyDescriptor(Symbol.prototype, 'description')?.get;

function nonFiniteNumber(value: number): SerializedValue {
    if (Number.isNaN(value)) {
        return { kind: 'number', value: 'NaN' };
    }
    return { kind: 'number', value: value < 0 ? '-Infinity' : 'Infinity' };
}

function serializeNumber(value: number): SerializedValue {
    if (Object.is(value, -0)) {
        return { kind: 'number', value: '-0' };
    }
    return Number.isFinite(value) ? { kind: 'number', value } : nonFiniteNumber(value);
}

function serializeBigInt(value: bigint, ledger: DiagnosticLedger): SerializedValue {
    if (value >= maximumBigInt || value <= -maximumBigInt) {
        return omitDiagnosticValue('bigint magnitude');
    }
    const preview = projectDiagnosticText(String(value), ledger);
    return preview.truncation === null
        ? { kind: 'bigint', value: preview.text }
        : omitDiagnosticValue(preview.truncation.reason);
}

function serializeSymbol(value: symbol, ledger: DiagnosticLedger): SerializedValue {
    const globalKey = Symbol.keyFor(value);
    const description: unknown = globalKey ?? symbolDescription?.call(value);
    const preview = projectDiagnosticText(typeof description === 'string' ? description : '', ledger);
    if (preview.truncation !== null) {
        return omitDiagnosticValue(preview.truncation.reason);
    }
    const name = globalKey === undefined ? 'Symbol' : 'Symbol.for';
    return { kind: 'symbol', value: `${name}(${preview.text})` };
}

function serializeText(value: unknown, ledger: DiagnosticLedger): SerializedValue | null {
    if (typeof value === 'symbol') {
        return serializeSymbol(value, ledger);
    }
    if (typeof value === 'string') {
        const preview = projectDiagnosticText(value, ledger);
        return { kind: 'string', value: preview.text, truncation: preview.truncation };
    }
    return null;
}

function serializeScalar(value: unknown, ledger: DiagnosticLedger): SerializedValue | null {
    if (typeof value === 'number') {
        return serializeNumber(value);
    }
    if (typeof value === 'bigint') {
        return serializeBigInt(value, ledger);
    }
    return typeof value === 'boolean' ? { kind: 'boolean', value } : null;
}

export function serializePrimitive(value: unknown, ledger: DiagnosticLedger): SerializedValue | null {
    if (value === null || value === undefined) {
        return { kind: value === null ? 'null' : 'undefined' };
    }
    return serializeScalar(value, ledger) ?? serializeText(value, ledger);
}
