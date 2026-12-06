import { AsyncLocalStorage } from 'node:async_hooks';
import type { RunResult, FailureFollowUp } from './run-result.ts';

type ResolveFollowUp = (result: RunResult) => Promise<readonly FailureFollowUp[]>;

const followUpContext = new AsyncLocalStorage<ResolveFollowUp | null>();

export function withFailureFollowUp<Value>(resolve: ResolveFollowUp | null, execute: () => Value): Value {
    return followUpContext.run(resolve, execute);
}

export async function resolveFailureFollowUp(result: RunResult): Promise<readonly FailureFollowUp[]> {
    return await (followUpContext.getStore()?.(result) ?? []);
}
