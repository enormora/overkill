import type { ExecuteCaseInput, ReportedCase } from './case-attempt-context.ts';
import { acceptsAnotherAttempt, completeLogicalCase, runCompleteAttempt } from './case-attempt-execution.ts';
import { appendAttempt } from './case-attempt-result.ts';
import { ownChildProcesses } from './child-process-ownership.ts';

export async function executeCase(input: ExecuteCaseInput, started: boolean): Promise<ReportedCase> {
    let chain: {
        readonly current: ExecuteCaseInput;
        readonly started: boolean;
        readonly history: ReportedCase | null;
    } = {
        current: input,
        started,
        history: null
    };
    for (;;) {
        const current = chain;
        const { value: { retry, completed } } = await ownChildProcesses(async function runOwnedAttempt() {
            return await input.context.dependencies.globalErrorObserver.runCase(
                current.current.testCase,
                { index: current.current.attempt },
                async function observeCompleteAttempt() {
                    return await runCompleteAttempt(current.current, current.started);
                }
            );
        });
        const history = appendAttempt(
            chain.history,
            retry && !acceptsAnotherAttempt(chain.current)
                ? await completeLogicalCase(chain.current, completed)
                : completed
        );
        if (!retry || !acceptsAnotherAttempt(chain.current)) {
            return history;
        }
        chain = { history, current: { ...chain.current, attempt: chain.current.attempt + 1 }, started: false };
    }
}
