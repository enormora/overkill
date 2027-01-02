import type { ProcessRequest } from './process-command.ts';
import type { PipeCompletion, TerminalCompletion } from './process-script.ts';

type CommandInvocation = {
    readonly command: string;
    readonly arguments?: readonly string[];
    readonly workingDirectory?: string | null;
    readonly environment?: Readonly<Record<string, string>> | null;
};
export type PipeCommandRequest = CommandInvocation & {
    readonly io?: { readonly kind: 'pipes'; };
    readonly completion?: PipeCompletion;
};
export type TerminalCommandRequest = CommandInvocation & {
    readonly io: {
        readonly kind: 'pty';
        readonly name: string;
        readonly columns: number;
        readonly rows: number;
    };
    readonly completion?: TerminalCompletion;
};
export type CommandRequest = PipeCommandRequest | TerminalCommandRequest;

function isTerminalRequest(request: CommandRequest): request is TerminalCommandRequest {
    return request.io?.kind === 'pty';
}

function processInvocation(request: CommandInvocation): Pick<ProcessRequest, 'command' | 'cwd' | 'env'> {
    return {
        command: [ request.command, ...request.arguments ?? [] ],
        cwd: request.workingDirectory ?? '.',
        env: request.environment ?? null
    };
}

export function processRequestForCommand(request: CommandRequest): ProcessRequest {
    const invocation = processInvocation(request);
    return isTerminalRequest(request)
        ? { ...invocation, io: request.io, completion: request.completion ?? { kind: 'exit' } }
        : { ...invocation, io: { kind: 'pipes' }, completion: request.completion ?? { kind: 'exit' } };
}
