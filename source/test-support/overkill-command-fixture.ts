import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { runOverkillCommandLine, type OverkillCommandLineRunRequest } from '../packages/test/command-line-runner.ts';
import { createLazyNodeCommandLineRunner } from '../packages/run/command-line.entry-point.ts';
import { integrationSdkCli, integrationSdkEntryPoint } from './integration-sdk.ts';

type EngineSdk = Readonly<typeof import('../packages/engine/engine.entry-point.ts')>;

export type CommandOutput = { readonly stdout: string; readonly stderr: string; readonly code: number; };
export type CommandOptions = { readonly cwd: string; };

export async function executeCheckoutOverkillBinary(
    args: readonly string[],
    options: CommandOptions,
    timeoutMilliseconds: number
): Promise<CommandOutput> {
    return await new Promise(function execute(resolve, reject) {
        execFile(
            process.execPath,
            [ '--disable-warning=PERM0004', integrationSdkCli, ...args ],
            { cwd: options.cwd, timeout: timeoutMilliseconds },
            function completed(error, stdout, stderr) {
                if (error === null) {
                    resolve({ code: 0, stdout, stderr });
                } else if (typeof error.code === 'number') {
                    resolve({ code: error.code, stdout, stderr });
                } else {
                    reject(new Error('Command execution failed.', { cause: error }));
                }
            }
        );
    });
}

export function startCheckoutOverkillBinary(
    args: readonly string[],
    options: CommandOptions,
    timeoutMilliseconds: number
): ChildProcess {
    return spawn(process.execPath, [ '--disable-warning=PERM0004', integrationSdkCli, ...args ], {
        cwd: options.cwd,
        stdio: 'ignore',
        timeout: timeoutMilliseconds
    });
}

type CommandDispatch = {
    readonly dispatch: typeof runOverkillCommandLine;
    readonly loadRunner: OverkillCommandLineRunRequest['loadRunner'];
};

async function executeCommand(
    args: readonly string[],
    options: CommandOptions,
    command: CommandDispatch
): Promise<CommandOutput> {
    let stdout = '';
    let stderr = '';
    const code = await command.dispatch({
        arguments: args,
        cwd: options.cwd,
        async writePreview(lines) {
            for (const line of lines) {
                stdout += `${line}\n`;
            }
        },
        loadRunner: command.loadRunner,
        stdout: {
            write(chunk) {
                stdout += chunk;
            }
        },
        stderr: {
            write(chunk) {
                stderr += chunk;
            }
        },
        applyExitCode() {
            return undefined;
        }
    });
    return { code, stdout, stderr };
}

export async function executeOverkillCommand(
    args: readonly string[],
    options: CommandOptions
): Promise<CommandOutput> {
    return await executeCommand(args, options, {
        dispatch: runOverkillCommandLine,
        async loadRunner() {
            return createLazyNodeCommandLineRunner(async function loadEngine() {
                return await import('../packages/engine/engine.entry-point.ts');
            });
        }
    });
}

export async function executeCheckoutOverkillCommand(
    args: readonly string[],
    options: CommandOptions
): Promise<CommandOutput> {
    const cliModule = integrationSdkEntryPoint('test/command-line-runner');
    const runnerModule = integrationSdkEntryPoint('run/command-line.entry-point');
    const engineModule = integrationSdkEntryPoint('engine/engine.entry-point');
    const { runOverkillCommandLine: dispatch } = await import(cliModule.href) as {
        readonly runOverkillCommandLine: typeof runOverkillCommandLine;
    };
    return await executeCommand(args, options, {
        dispatch,
        async loadRunner() {
            const { createLazyNodeCommandLineRunner: createRunner } = await import(runnerModule.href) as {
                readonly createLazyNodeCommandLineRunner: typeof createLazyNodeCommandLineRunner;
            };
            return createRunner(async function loadEngine() {
                return await import(engineModule.href) as EngineSdk;
            });
        }
    });
}
