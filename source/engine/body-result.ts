import { isImplementationLoadError } from '../implementation-load-error.ts';
import type { AssertionNode } from '../assertion-protocol/assertion-node.ts';
import type { ThrownErrorRecord } from '../assertion-protocol/thrown-error-record.ts';
import type { CaseId, WorkId } from './identity.ts';
import { CaseRunnerError, type RunnerError } from './runner-error.ts';
import type { TestContractFailure } from './test-result.ts';

export type ExecutedBody = {
    readonly bodyError: ThrownErrorRecord | null;
    readonly cleanupErrors: readonly ThrownErrorRecord[];
    readonly contractFailures: readonly TestContractFailure[];
    readonly inconclusiveReason: string | null;
    readonly requireFailed: boolean;
    readonly runnerErrors: readonly RunnerError[];
    readonly returnedAssertions: readonly AssertionNode[];
};

export function bodyImplementationLoadError(error: unknown, id: CaseId, workId: WorkId): RunnerError | null {
    if (!isImplementationLoadError(error)) {
        return null;
    }
    const failure = new CaseRunnerError(error.message, { cause: error, subtype: 'loader' });
    return failure.runnerError(id, workId);
}
