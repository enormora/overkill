import { isProxy } from '../platform/platform.ts';
import { boundDiagnosticText } from './diagnostic-text.ts';
import { maximumDiagnosticDepth, readOwnDiagnosticValue } from './diagnostic-projection.ts';

type DiagnosticError = {
    readonly name: string;
    readonly message: string;
    readonly stack: string | null;
    readonly hasStackAccessor: boolean;
};

const domName = Object.getOwnPropertyDescriptor(DOMException.prototype, 'name')?.get;
const domMessage = Object.getOwnPropertyDescriptor(DOMException.prototype, 'message')?.get;

const errorBrand: unknown = Reflect.get(Error, 'isError');

export function isNativeDiagnosticError(value: unknown): value is Error {
    return typeof errorBrand === 'function' && Reflect.apply(errorBrand, Error, [ value ]) === true;
}

function hasSafePrototype(value: unknown): value is Readonly<Record<string, unknown>> {
    return value !== null && typeof value === 'object' && !isProxy(value);
}

function safeErrorName(value: Readonly<Error>): string {
    let candidate: unknown = value;
    for (let depth = 0; depth < maximumDiagnosticDepth && hasSafePrototype(candidate); depth += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(candidate, 'name');
        if (descriptor !== undefined) {
            return typeof descriptor.value === 'string' ? descriptor.value : 'Error';
        }
        candidate = Object.getPrototypeOf(candidate);
    }
    return 'Error';
}

function nativeStack(value: Readonly<Error>): Pick<DiagnosticError, 'hasStackAccessor' | 'stack'> {
    const descriptor = Object.getOwnPropertyDescriptor(value, 'stack');
    return {
        stack: typeof descriptor?.value === 'string' ? descriptor.value : null,
        hasStackAccessor: descriptor !== undefined && !Object.hasOwn(descriptor, 'value')
    };
}

function readDomFields(value: Readonly<Error>): DiagnosticError | null {
    const name: unknown = domName?.call(value);
    const message: unknown = domMessage?.call(value);
    return typeof name === 'string' && typeof message === 'string' ? { name, message, ...nativeStack(value) } : null;
}

function readDomException(value: Readonly<Error>): DiagnosticError | null {
    try {
        return readDomFields(value);
    } catch {
        return null;
    }
}

export function readDiagnosticError(value: unknown): DiagnosticError | null {
    if (!isNativeDiagnosticError(value) || isProxy(value)) {
        return null;
    }
    const dom = readDomException(value);
    if (dom !== null) {
        return dom;
    }
    const message = readOwnDiagnosticValue(value, 'message');
    return { name: safeErrorName(value), message: typeof message === 'string' ? message : '', ...nativeStack(value) };
}

export function retainDiagnosticStack(error: DiagnosticError | null): string | null {
    if (error === null) {
        return null;
    }
    if (error.stack !== null) {
        return boundDiagnosticText(error.stack);
    }
    return error.hasStackAccessor ? '[serialization omitted: stack-accessor]' : null;
}

export function messageFromThrownValue(value: unknown): string {
    if (value === null || typeof value !== 'object' && typeof value !== 'function') {
        return String(value);
    }
    return 'Non-error diagnostic';
}

export function readOwnErrorField(value: unknown, property: string): string | null {
    if (!hasSafePrototype(value)) {
        return null;
    }
    const field = readOwnDiagnosticValue(value, property);
    return typeof field === 'string' ? field : null;
}

function boundedErrorField(error: unknown, property: string): string | null {
    const field = readOwnErrorField(error, property);
    return field === null ? null : boundDiagnosticText(field);
}

export type SerializedPermissionDeniedError = {
    readonly code: string | null;
    readonly message: string;
    readonly name: string;
    readonly permission: string | null;
    readonly resource: string | null;
    readonly stack: string | null;
};

export function projectPermissionError(error: unknown): SerializedPermissionDeniedError {
    const details = readDiagnosticError(error);
    return {
        code: boundedErrorField(error, 'code'),
        message: boundDiagnosticText(details?.message ?? 'Permission denied.'),
        name: boundDiagnosticText(details?.name ?? 'Error'),
        permission: boundedErrorField(error, 'permission'),
        resource: boundedErrorField(error, 'resource'),
        stack: retainDiagnosticStack(details)
    };
}
