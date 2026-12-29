import { serializeValue } from '../compare/serialized-value.ts';
import type { AttemptId, WorkId } from '../test-backbone/identity.ts';
import { portableOutcome } from '../test-backbone/portable-outcome.ts';
import type { DocumentTestRequest, RemoteCaseResult } from '../test-backbone/remote-case-body.ts';
import type { RunnerError } from '../test-backbone/runner-error.ts';

export type DocumentTestReply = {
    readonly attempt: AttemptId;
    readonly result: RemoteCaseResult;
    readonly work: WorkId;
};

export const maximumReplyCharacters = 16_777_216;

function portableRunnerError(error: RunnerError): RunnerError {
    return { ...error, cause: serializeValue(error.cause) };
}

function portableResult(result: RemoteCaseResult): RemoteCaseResult {
    const runnerErrors = result.runnerErrors.map(portableRunnerError);
    return result.kind === 'crashed'
        ? { ...result, runnerErrors }
        : { ...result, outcome: portableOutcome(result.outcome), runnerErrors };
}

function describeValueWithoutJson(_key: string, value: unknown): unknown {
    const hasNoJson = typeof value === 'bigint' || typeof value === 'number' && !Number.isFinite(value);
    return hasNoJson ? String(value) : value;
}

function encodeReply(reply: DocumentTestReply): string {
    return JSON.stringify(reply, describeValueWithoutJson);
}

export function requestRunnerError(
    request: DocumentTestRequest,
    error: Pick<RunnerError, 'cause' | 'message' | 'subtype'>
): RunnerError {
    const { attempt, work } = request;
    return {
        ...error,
        attributedTo: work.case,
        attributedToAttempt: attempt,
        attributedToWork: work,
        diagnostics: []
    };
}

export function encodeDocumentTestReply(request: DocumentTestRequest, result: RemoteCaseResult): string {
    const { attempt, work } = request;
    const reply = encodeReply({ attempt, result: portableResult(result), work });
    if (reply.length <= maximumReplyCharacters) {
        return reply;
    }
    const oversized = requestRunnerError(request, {
        cause: null,
        message: `The page has a test result with ${reply.length} characters. The limit is ${maximumReplyCharacters}.`,
        subtype: 'crash'
    });
    return encodeReply({ attempt, result: { kind: 'crashed', runnerErrors: [ oversized ] }, work });
}
