import type { RunExecutionReply } from '../../run/execution-session-types.ts';
import type { RunnerError } from '../../engine/run-result.ts';
import { executionTermination } from '../../execution-termination.ts';

type ResultReply = Extract<RunExecutionReply, { readonly kind: 'result'; }>;

export function isTimeoutInterruption(error: RunnerError): boolean {
    return error.subtype === 'crash' && executionTermination(error.cause) !== null;
}

export function isInterruptedExecution(reply: ResultReply): boolean {
    return reply.result.runnerErrors.some(function knownTimeout(error) {
        return isTimeoutInterruption(error) &&
            (reply.deadlineExceeded || executionTermination(error.cause) === 'hard-timeout');
    });
}
