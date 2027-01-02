import { z } from 'zod/v4';
import { isProxy } from '../platform/platform.ts';
import { messageFromThrownValue, readDiagnosticError, readOwnErrorField } from './diagnostic-error.ts';
import { readOwnDiagnosticValue } from './diagnostic-projection.ts';
import { boundDiagnosticText } from './diagnostic-text.ts';

const maximumCauses = 5;
const maximumMembers = 5;

function isInspectable(failure: unknown): failure is Record<string, unknown> {
    return typeof failure === 'object' && failure !== null && !isProxy(failure);
}

function describeSchemaViolations(error: Readonly<z.ZodError>): string {
    return error
        .issues
        .map(function describeViolation({ message, path }) {
            return path.length === 0 ? message : `${path.map(String).join('.')}: ${message}`;
        })
        .join('; ');
}

function readErrorReason(failure: Readonly<Record<string, unknown>>): string | null {
    const error = readDiagnosticError(failure);

    if (error === null) {
        return readOwnErrorField(failure, 'message');
    }

    return error.message.length > 0 ? error.message : error.name;
}

function readReason(failure: unknown): string | null {
    if (!isInspectable(failure)) {
        return typeof failure === 'object' || typeof failure === 'function' ? null : messageFromThrownValue(failure);
    }

    return failure instanceof z.ZodError ? describeSchemaViolations(failure) : readErrorReason(failure);
}

function isPresent<Value>(value: Value | null): value is Value {
    return value !== null;
}

function appendReason(message: string, reason: string): string {
    const text = boundDiagnosticText(reason);
    const withoutPeriod = text.replace(/\.$/u, '');

    if (message.startsWith(withoutPeriod) || message.includes(` ${withoutPeriod}`)) {
        return message;
    }

    return /\.\s.*\.$/su.test(message) ? `${message} ${text}` : `${message.replace(/\.$/u, '')}: ${text}`;
}

function causeChain(failure: unknown): readonly unknown[] {
    const chain: unknown[] = [];
    let current = failure;

    while (current !== null && current !== undefined && chain.length < maximumCauses) {
        chain.push(current);
        current = isInspectable(current) ? readOwnDiagnosticValue(current, 'cause') : null;
    }

    return chain;
}

function describeMember(member: unknown): string | null {
    const [ reason = null, ...causes ] = causeChain(member).map(readReason).filter(isPresent);

    return reason === null ? null : causes.reduce(appendReason, reason);
}

function aggregateMembers(failure: unknown): readonly unknown[] {
    const members = isInspectable(failure) && failure instanceof AggregateError
        ? readOwnDiagnosticValue(failure, 'errors')
        : null;

    return Array.isArray(members) && !isProxy(members) ? members : [];
}

function describeMembers(failure: unknown): string | null {
    const members = aggregateMembers(failure);
    const inspected = Array.from({ length: Math.min(members.length, maximumMembers) }, function (_value, index) {
        return describeMember(readOwnDiagnosticValue(members, index));
    });
    const omitted = members.length > maximumMembers ? `${members.length - maximumMembers} more` : null;
    const reasons = [ ...inspected, omitted ].filter(isPresent);

    return reasons.length === 0 ? null : reasons.join('; ').replaceAll('.; ', '; ');
}

export function messageWithReasons(message: string, cause: unknown): string {
    return causeChain(cause)
        .flatMap(function readReasons(failure) {
            return [ readReason(failure), describeMembers(failure) ].filter(isPresent);
        })
        .reduce(appendReason, message);
}
