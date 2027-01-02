import { messageFromThrownValue, readDiagnosticError } from '../compare/diagnostic-error.ts';
import type { ExecutionGlobalErrorObserver } from '../engine/execution-global-error-observer.ts';
import type { RunnerError } from '../engine/run-result.ts';
import { runnerErrorsFromFailure } from './failure-runner-errors.ts';
import { ReportedCollectionError } from './run-errors.ts';
import { serializeError } from './worker-pool-host-protocol.ts';
import type { WorkerPoolCollectionFailure } from './worker-pool-protocol.ts';

const missingObservedWorkerError: RunnerError = {
    attributedToAttempt: null,
    attributedTo: null,
    attributedToWork: null,
    cause: null,
    diagnostics: [],
    message: 'Worker-pool worker failed after a process-level runtime error.',
    subtype: 'crash'
};

export function observedWorkerErrors(observer: ExecutionGlobalErrorObserver): ReportedCollectionError {
    const [ first = missingObservedWorkerError, ...remaining ] = observer.takeErrors();

    return new ReportedCollectionError([ first, ...remaining ], { cause: first });
}

function survivesTransport(value: unknown): boolean {
    try {
        JSON.stringify(structuredClone(value));

        return true;
    } catch {
        return false;
    }
}

function transportableCause(cause: unknown): unknown {
    if (readDiagnosticError(cause) !== null) {
        return serializeError(cause);
    }

    return survivesTransport(cause) ? cause : messageFromThrownValue(cause);
}

function transportableRunnerError(error: RunnerError): RunnerError {
    return { ...error, cause: transportableCause(error.cause) };
}

export function workerPoolCollectionFailure(error: unknown): WorkerPoolCollectionFailure {
    const [ first, ...remaining ] = runnerErrorsFromFailure(error);

    return { collectionErrors: [ transportableRunnerError(first), ...remaining.map(transportableRunnerError) ] };
}

export function isWorkerPoolCollectionFailure(value: unknown): value is WorkerPoolCollectionFailure {
    return value !== null && typeof value === 'object' && Object.hasOwn(value, 'collectionErrors');
}
