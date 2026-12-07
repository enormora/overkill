import type { RunExecutionSession } from '../../run/execution-session-types.ts';
import type { FrozenMicrotestPolicy, RunExecutionSessionOptions } from '../../run/run-types.ts';
import { mutationLifecycleUrl } from './mutation-lifecycle.ts';

export async function mutationSessionOptions(
    policy: FrozenMicrotestPolicy,
    seed: string,
    environment: RunExecutionSessionOptions['environment']
): Promise<RunExecutionSessionOptions> {
    const { createPlainOutputRenderer } = await import('../engine/engine.entry-point.ts');
    return {
        command: {
            kind: 'frozen-policy',
            policy,
            invocation: { seed: { value: BigInt(seed) }, selection: { kind: 'all' } },
            reporting: { outputRenderer: createPlainOutputRenderer(), reporters: [] }
        },
        lifecycle: { moduleUrl: mutationLifecycleUrl, exportName: 'createMutationLifecycle' },
        environment
    };
}

export async function openMutationSession(
    options: RunExecutionSessionOptions,
    signal: Readonly<AbortSignal> | null
): Promise<RunExecutionSession> {
    const { orchestrator } = await import('../run/run.entry-point.ts');
    signal?.throwIfAborted();
    return orchestrator.createExecutionSession(options);
}
