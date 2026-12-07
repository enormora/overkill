import { match, P } from 'ts-pattern';
import type { JsonValue } from 'type-fest';
import type { InvocationBudget } from '../../invocation-budget.ts';
import type { FrozenMicrotestPolicy, RunExecutionSessionOptions } from '../../run/run-types.ts';
import type { RunExecutionReply, RunExecutionSession } from '../../run/execution-session-types.ts';
import type { CampaignClient } from './campaign-client.ts';
import { mutationSessionOptions, openMutationSession } from './mutation-session.ts';

export type MutationRunnerExecution = {
    readonly admitEnvironment: (mode: 'dry' | 'runtime' | 'static', reload: boolean) => void;
    readonly environmentLifetime: 'fresh' | 'reused';
    readonly run: (data: JsonValue, budget: InvocationBudget) => Promise<RunExecutionReply>;
    readonly dispose: () => Promise<void>;
};

export type MutationRunnerExecutionInput = {
    readonly policy: FrozenMicrotestPolicy;
    readonly seed: string;
    readonly freshState: boolean;
    readonly client: CampaignClient;
    readonly signal: AbortSignal;
};
export type MutationExecutionSessionFactory = (
    options: RunExecutionSessionOptions
) => Promise<RunExecutionSession> | RunExecutionSession;

export async function createCampaignMutationExecution(
    input: MutationRunnerExecutionInput,
    createSession: MutationExecutionSessionFactory
): Promise<MutationRunnerExecution> {
    const { policy, seed, freshState, client, signal } = input;
    let loaded: 'pristine' | 'runtime' | 'static' = 'pristine';
    const fresh = freshState || policy.profile.execution.processModel === 'supervised-process';
    const options = fresh ? null : await mutationSessionOptions(policy, seed, 'profile-default');
    const local = options === null ? null : await createSession(options);
    return {
        admitEnvironment(mode, reload) {
            const replacement = reload || [ loaded, mode ].includes('static');
            if (!fresh && loaded !== 'pristine' && replacement) {
                throw new Error(
                    'Loaded native ESM requires Stryker worker replacement for reload or static transitions.'
                );
            }
            loaded = mode === 'dry' ? 'runtime' : mode;
        },
        environmentLifetime: fresh ? 'fresh' : 'reused',
        async run(data, budget) {
            signal.throwIfAborted();
            if (local !== null) {
                return await local.run({
                    data,
                    timeoutMilliseconds: budget.remainingMilliseconds(),
                    signal: AbortSignal.any([ signal, budget.signal ])
                });
            }
            const reply = await client.request({
                kind: 'invoke',
                data
            }, budget);
            return match(reply)
                .with({ kind: P.union('result', 'failure', 'timeout') }, function executionReply(result) {
                    return result;
                })
                .otherwise(function rejectExecutionReply() {
                    throw new Error('Campaign IPC returned an invalid execution reply.');
                });
        },
        async dispose() {
            if (local === null) {
                if (!signal.aborted) {
                    await client.request({ kind: 'release' }, null);
                }
            } else {
                await local.dispose();
            }
        }
    };
}

export async function createMutationRunnerExecution(
    input: MutationRunnerExecutionInput
): Promise<MutationRunnerExecution> {
    return await createCampaignMutationExecution(input, async function openLocalSession(options) {
        return await openMutationSession(options, input.signal);
    });
}
