import { types } from 'node:util';
import { canonicalJson } from '../canonical-identity.ts';

type Evidence = boolean | number | string | readonly Evidence[];
type Capture = (value: unknown, depth: number, binaryCovered: boolean) => Evidence | null;

const missing = Symbol('missing diagnostic data');
const bytesPerCodeUnit = 2;
const incompleteKinds = new Set([
    'opaque',
    'unavailable',
    'function',
    'symbol',
    'omitted',
    'unknown',
    'incomplete',
    'partial'
]);

const maximumDepth = 64;
const entryCost = 16;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
    return value !== null && typeof value === 'object' && !types.isProxy(value) &&
        Object.getPrototypeOf(value) === Object.prototype;
}

function readData(value: Readonly<Record<string, unknown>> | readonly unknown[], key: string): unknown {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) {
        return missing;
    }
    const field: unknown = descriptor.value;
    return field;
}

function isByteArray(value: unknown): value is readonly unknown[] {
    return !types.isProxy(value) && Array.isArray(value);
}

function hasBinaryOperand(value: unknown, size: unknown): boolean {
    if (
        typeof size !== 'number' || !isRecord(value) || readData(value, 'byteLength') !== size ||
        readData(value, 'truncation') !== null
    ) {
        return false;
    }
    const bytes = readData(value, 'bytes');
    return isByteArray(bytes) && bytes.length === size;
}

function hasTruncatedEvidence(value: Readonly<Record<string, unknown>>): boolean {
    const truncation = readData(value, 'truncation');
    return truncation !== missing && truncation !== null || readData(value, 'truncated') === true;
}

function hasIncompleteEvidence(value: Readonly<Record<string, unknown>>, binaryCovered: boolean): boolean {
    const kind = readData(value, 'kind');
    return hasTruncatedEvidence(value) ||
        typeof kind === 'string' && incompleteKinds.has(kind) ||
        kind === 'binary' && !binaryCovered;
}

function hasCompleteBinaryDiff(record: Readonly<Record<string, unknown>>, key: string): boolean {
    const field = key === 'diff' ? readData(record, key) : null;
    return isRecord(field) &&
        hasBinaryOperand(readData(record, 'actual'), readData(field, 'actualSize')) &&
        hasBinaryOperand(readData(record, 'expected'), readData(field, 'expectedSize'));
}

function captureEntries(
    record: Readonly<Record<string, unknown>>,
    depth: number,
    capture: Capture,
    spend: (cost: number) => boolean
): Evidence | null {
    const entries: [string, Evidence][] = [];
    for (const key of Reflect.ownKeys(record)) {
        if (typeof key !== 'string' || !spend(key.length * bytesPerCodeUnit + entryCost)) {
            return null;
        }
        const captured = capture(readData(record, key), depth + 1, hasCompleteBinaryDiff(record, key));
        if (captured === null) {
            return null;
        }
        entries.push([ key, captured ]);
    }
    entries.sort(function compareKeys(left, right) {
        return left[0] < right[0] ? -1 : Number(left[0] !== right[0]);
    });
    return [ 'record', entries ];
}

function captureArray(array: readonly unknown[], depth: number, capture: Capture, budget: number): Evidence | null {
    if (
        array.length > budget / entryCost || Object.getPrototypeOf(array) !== Array.prototype ||
        Reflect.ownKeys(array).length !== array.length + 1
    ) {
        return null;
    }
    const entries: Evidence[] = [];
    for (let index = 0; index < array.length; index += 1) {
        const captured = capture(readData(array, String(index)), depth + 1, false);
        if (captured === null) {
            return null;
        }
        entries.push(captured);
    }
    return [ 'array', entries ];
}

function captureNullish(input: unknown): Evidence | null {
    if (input === null) {
        return [ 'null' ];
    }
    return input === undefined ? [ 'undefined' ] : null;
}

function captureScalar(input: unknown): Evidence | null {
    if (typeof input === 'string' || typeof input === 'boolean') {
        return input;
    }
    if (typeof input === 'number') {
        return [ 'number', Object.is(input, -0) ? '-0' : String(input) ];
    }
    return captureNullish(input);
}

export function captureDiagnosticContent(value: unknown, budget: number): string | null {
    let remaining = budget;

    function spend(cost: number): boolean {
        remaining -= cost;
        return remaining >= 0;
    }

    function captureBigInt(input: bigint): Evidence | null {
        if (BigInt.asIntN(remaining, input) !== input) {
            return null;
        }
        const digits = String(input);
        return spend(digits.length * bytesPerCodeUnit) ? [ 'bigint', digits ] : null;
    }

    function captureValue(input: unknown, depth: number, binaryCovered: boolean, read: Capture): Evidence | null {
        if (typeof input === 'bigint') {
            return captureBigInt(input);
        }
        if (!types.isProxy(input) && Array.isArray(input)) {
            return captureArray(input, depth, read, remaining);
        }
        if (isRecord(input)) {
            return hasIncompleteEvidence(input, binaryCovered) ? null : captureEntries(input, depth, read, spend);
        }
        return captureScalar(input);
    }

    function capture(input: unknown, depth: number, binaryCovered: boolean): Evidence | null {
        if (depth > maximumDepth || !spend(entryCost)) {
            return null;
        }
        if (
            typeof input === 'string' &&
            (!spend(input.length * bytesPerCodeUnit) || input.includes('[serialization omitted:'))
        ) {
            return null;
        }
        return captureValue(input, depth, binaryCovered, capture);
    }

    const captured = capture(value, 0, false);
    return captured === null ? null : canonicalJson(captured);
}
