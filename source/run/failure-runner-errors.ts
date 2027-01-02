import { messageWithReasons } from '../compare/failure-reasons.ts';
import type { NonEmptyReadonlyArray } from '../assertion-protocol/assertion-node-shape.ts';
import type { RunnerError } from '../engine/run-result.ts';
import { runExecutionFailure } from './execution-failure.ts';
import { RunCollectionError } from './run-errors.ts';

export function runnerErrorsFromFailure(error: unknown): NonEmptyReadonlyArray<RunnerError> {
    if (error instanceof RunCollectionError) {
        const [ first, ...remaining ] = error.runnerErrors();

        return [ first ?? error.runnerError(), ...remaining ];
    }

    return [ {
        attributedToAttempt: null,
        attributedTo: null,
        attributedToWork: null,
        cause: error instanceof AggregateError
            ? { cause: runExecutionFailure(error.cause), errors: error.errors.map(runExecutionFailure) }
            : error,
        diagnostics: [],
        message: error instanceof Error ? messageWithReasons(error.message, error) : String(error),
        subtype: 'loader'
    } ];
}
