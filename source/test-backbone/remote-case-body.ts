import type { AttemptId, WorkId } from './identity.ts';
import type { RunnerError } from './runner-error.ts';
import type { TestOutcome } from './test-result.ts';
import type { TestScope } from './test-scope.ts';

export type RemoteCaseResult =
    { readonly kind: 'completed'; readonly outcome: TestOutcome; readonly runnerErrors: readonly RunnerError[]; } |
    { readonly kind: 'crashed'; readonly runnerErrors: readonly RunnerError[]; };

export type DocumentTestRequest = {
    readonly attempt: AttemptId;
    readonly seed: bigint;
    readonly work: WorkId;
};

export type TestDocument = {
    readonly runTest: (request: DocumentTestRequest, signal: AbortSignal) => Promise<RemoteCaseResult>;
};

export type OpenTestDocument = (
    host: Pick<TestScope, 'cleanup' | 'signal'>,
    work: WorkId
) => Promise<TestDocument>;
