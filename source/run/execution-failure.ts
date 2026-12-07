import { types } from 'node:util';
import { boundDiagnosticText } from '../compare/diagnostic-text.ts';
import { messageFromThrownValue, readDiagnosticError, retainDiagnosticStack } from '../compare/diagnostic-error.ts';
import { ConfigError } from '../config/config-error.ts';
import { RunCollectionError, RunResolutionError } from './run-errors.ts';
import type { RunExecutionFailure } from './execution-failure-schema.ts';

type CollectionFailure = Extract<RunExecutionFailure, { readonly kind: 'collection-error'; }>;

class RunExecutionCollectionError extends RunCollectionError {
    private readonly failure: CollectionFailure;

    public constructor(failure: CollectionFailure, options: Readonly<ErrorOptions>) {
        super(failure.message, options, failure.errors[0].subtype);
        this.name = 'RunExecutionCollectionError';
        this.failure = failure;
    }

    public override runnerError(): CollectionFailure['errors'][number] {
        return this.failure.errors[0];
    }

    public override runnerErrors(): CollectionFailure['errors'] {
        return this.failure.errors;
    }
}

function ownFailureCause(error: unknown): unknown {
    return typeof error === 'object' && error !== null
        ? Object.getOwnPropertyDescriptor(error, 'cause')?.value
        : undefined;
}

function failureDetails(error: unknown): Pick<RunExecutionFailure, 'cause' | 'message' | 'name' | 'stack'> {
    const captured = readDiagnosticError(error);
    return {
        name: boundDiagnosticText(captured?.name ?? 'Error'),
        message: boundDiagnosticText(captured?.message ?? messageFromThrownValue(error)),
        cause: captured === null ? error : ownFailureCause(error),
        stack: retainDiagnosticStack(captured)
    };
}

function executionCause(error: unknown, cause: unknown): unknown {
    if (!(error instanceof AggregateError)) {
        return cause;
    }
    const errors: unknown = Object.getOwnPropertyDescriptor(error, 'errors')?.value;
    return { cause, errors };
}

function classifyExecutionFailure(
    error: unknown,
    fields: Pick<RunExecutionFailure, 'cause' | 'message' | 'name' | 'stack'>
): RunExecutionFailure {
    if (error instanceof ConfigError) {
        return { ...fields, kind: 'config-error' };
    }
    if (error instanceof RunResolutionError) {
        return { ...fields, kind: 'resolution-error', code: error.code() };
    }
    if (error instanceof RunCollectionError) {
        const [ first, ...remaining ] = error.runnerErrors();
        if (first !== undefined) {
            return { ...fields, kind: 'collection-error', errors: [ first, ...remaining ] };
        }
    }
    return { ...fields, kind: 'error', cause: executionCause(error, fields.cause) };
}

export function runExecutionFailure(error: unknown): RunExecutionFailure {
    const fields = failureDetails(error);
    return types.isProxy(error) ? { ...fields, kind: 'error' } : classifyExecutionFailure(error, fields);
}

function restoredInvocationError(failure: RunExecutionFailure): Error {
    if (failure.kind === 'config-error') {
        return new ConfigError(failure.message, { cause: failure.cause });
    }
    if (failure.kind === 'resolution-error') {
        return new RunResolutionError(failure.message, { cause: failure.cause }, failure.code);
    }
    if (failure.kind === 'collection-error') {
        return new RunExecutionCollectionError(failure, { cause: failure.cause });
    }
    const unexpected: Extract<RunExecutionFailure, { readonly kind: 'error'; }> = failure;
    return new Error(unexpected.message, { cause: unexpected.cause });
}

export function restoreRunExecutionFailure(failure: RunExecutionFailure): Error {
    const error = restoredInvocationError(failure);
    error.name = failure.name;
    if (failure.stack !== null) {
        error.stack = failure.stack;
    }
    return error;
}
