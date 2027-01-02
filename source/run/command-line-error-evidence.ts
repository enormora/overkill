import { types } from 'node:util';
import { messageWithReasons } from '../compare/failure-reasons.ts';
import { boundDiagnosticText } from '../compare/diagnostic-text.ts';
import { messageFromThrownValue, readDiagnosticError } from '../compare/diagnostic-error.ts';
import type { RunnerError } from '../engine/run-result.ts';

export function formatRunnerError(error: RunnerError): string {
    return `Overkill runner error: ${error.message}`;
}

function formatError(error: unknown): string {
    const details = readDiagnosticError(error);
    return boundDiagnosticText(
        details === null ? messageFromThrownValue(error) : messageWithReasons(details.message, error)
    );
}

function isInspectableObject(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !types.isProxy(value);
}

function isRunnerError(value: unknown): value is RunnerError {
    return isInspectableObject(value) &&
        typeof Object.getOwnPropertyDescriptor(value, 'message')?.value === 'string' &&
        typeof Object.getOwnPropertyDescriptor(value, 'subtype')?.value === 'string';
}

function isAggregateFailure(error: unknown): error is AggregateError {
    return !types.isProxy(error) && error instanceof AggregateError;
}

function aggregateEntries(error: AggregateError): readonly unknown[] {
    const errors: unknown = Object.getOwnPropertyDescriptor(error, 'errors')?.value;
    return Array.isArray(errors) && !types.isProxy(errors) ? errors : [];
}

export function primaryError(error: unknown): unknown {
    if (!isAggregateFailure(error)) {
        return error;
    }

    const cause: unknown = Object.getOwnPropertyDescriptor(error, 'cause')?.value;
    const first: unknown = Object.getOwnPropertyDescriptor(aggregateEntries(error), 0)?.value;
    return cause ?? first ?? error;
}

function formatSupplementalError(error: unknown): string {
    if (isRunnerError(error)) {
        return formatRunnerError(error);
    }

    return `Overkill internal error: ${formatError(error)}`;
}

const maximumAggregateDiagnostics = 100;

const unreadableEntry = Symbol('unreadable aggregate entry');

function readAggregateEntry(entries: readonly unknown[], index: number): unknown {
    const descriptor = Object.getOwnPropertyDescriptor(entries, index);
    return descriptor !== undefined && Object.hasOwn(descriptor, 'value') ? descriptor.value : unreadableEntry;
}

function supplementalDiagnostics(error: AggregateError, primary: unknown): readonly string[] {
    const entries = aggregateEntries(error);
    const diagnostics: string[] = [];
    let skippedPrimary = false;
    for (let index = 0; index < Math.min(entries.length, maximumAggregateDiagnostics); index += 1) {
        const entry = readAggregateEntry(entries, index);
        if (!skippedPrimary && entry === primary) {
            skippedPrimary = true;
        } else if (entry !== unreadableEntry) {
            diagnostics.push(formatSupplementalError(entry));
        }
    }
    return diagnostics;
}

export function formatErrorDiagnostics(label: string, error: unknown): readonly string[] {
    const primary = primaryError(error);
    const initial = `Overkill ${label}: ${formatError(primary)}`;
    if (!isAggregateFailure(error)) {
        return [ initial ];
    }
    const omission = aggregateEntries(error).length > maximumAggregateDiagnostics
        ? [ `[serialization omitted: aggregate entries ${maximumAggregateDiagnostics}]` ]
        : [];
    return [ initial, ...supplementalDiagnostics(error, primary), ...omission ];
}
