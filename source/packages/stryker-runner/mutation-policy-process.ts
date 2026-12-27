import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ConfigError } from '../../config/config-error.ts';
import { RunResolutionError } from '../../run/run-errors.ts';
import type { FrozenMicrotestPolicy } from '../../run/run-types.ts';
import {
    mutationPolicyProcessArgument,
    mutationPolicyProcessUrl,
    readMutationPolicyEnvironment
} from './mutation-policy-process.entry-point.ts';
import { mutationPolicyResponseSchema, type MutationPolicyRequest } from './mutation-policy-protocol.ts';
import type { OverkillRunnerOptions } from './runner-settings-schema.ts';
import type { MutationSandbox } from './mutation-sandbox.ts';

type MutationPolicyInitialization = {
    readonly sandbox: MutationSandbox | null;
    readonly cwd: string;
    readonly settings: OverkillRunnerOptions;
    readonly signal: AbortSignal;
};

function readPolicyResponse(message: unknown): FrozenMicrotestPolicy {
    const response = mutationPolicyResponseSchema.parse(message);
    if (response.kind === 'policy') {
        return response.policy;
    }
    if (response.kind === 'config-error') {
        throw new ConfigError(response.message, {
            cause: response.cause === null ? undefined : new Error(response.cause)
        });
    }
    if (response.kind === 'resolution-error') {
        throw new RunResolutionError(response.message, undefined, response.code);
    }
    throw new Error(response.message);
}

type PolicyResolverOnce = {
    (event: 'error', listener: (error: Error) => void): unknown;
    (event: 'close', listener: (code: number | null, termination: string | null) => void): unknown;
    (event: 'message', listener: (message: unknown) => void): unknown;
};
type PolicyResolverProcess = {
    readonly once: PolicyResolverOnce;
    readonly send: (message: MutationPolicyRequest, callback: (error: Error | null) => void) => boolean;
    readonly kill: (signal: 'SIGKILL') => boolean;
};
export type PolicyResolverFactory = (input: MutationPolicyInitialization) => PolicyResolverProcess;

function startPolicyResolver(input: MutationPolicyInitialization): PolicyResolverProcess {
    return fork(fileURLToPath(mutationPolicyProcessUrl), [ mutationPolicyProcessArgument ], {
        cwd: input.cwd,
        env: readMutationPolicyEnvironment(),
        execArgv: [],
        killSignal: 'SIGKILL',
        signal: input.signal,
        stdio: [ 'ignore', 'inherit', 'inherit', 'ipc' ]
    });
}

export async function requestMutationPolicy(
    input: MutationPolicyInitialization,
    start: PolicyResolverFactory
): Promise<FrozenMicrotestPolicy> {
    const resolver = start(input);
    const closed = new Promise<void>(function observeResolverClose(resolve) {
        resolver.once('close', function resolverClosed() {
            resolve();
        });
    });
    try {
        return await new Promise<FrozenMicrotestPolicy>(function receivePolicy(resolve, reject) {
            resolver.once('error', reject);
            resolver.once('close', function resolverClosedWithoutPolicy(code, termination) {
                reject(
                    new Error(
                        `Mutation policy resolver exited without a result (${String(code)}, ${String(termination)}).`
                    )
                );
            });
            resolver.once('message', function decodePolicy(message) {
                try {
                    resolve(readPolicyResponse(message));
                } catch (error: unknown) {
                    reject(
                        error instanceof Error
                            ? error
                            : new Error('Invalid mutation policy response.', { cause: error })
                    );
                }
            });
            resolver.send(
                { kind: 'resolve-policy', cwd: input.cwd, sandbox: input.sandbox, settings: input.settings },
                function policyRequestSent(error) {
                    if (error !== null) {
                        reject(error);
                    }
                }
            );
        });
    } finally {
        resolver.kill('SIGKILL');
        await closed;
    }
}

export async function initializeMutationPolicy(input: MutationPolicyInitialization): Promise<FrozenMicrotestPolicy> {
    return await requestMutationPolicy(input, startPolicyResolver);
}
