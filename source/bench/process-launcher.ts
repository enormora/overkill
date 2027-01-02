import { spawn } from 'node:child_process';
import { openChildrenUsage } from './children-usage.ts';
import { observeCommandUsage, type CommandUsageObservation, type CommandUsageSource } from './command-usage.ts';
import {
    launchPipeProcess,
    launchTerminalProcess,
    type ProcessChild,
    type ProcessLaunch
} from './process-child.ts';
import type { ProcessCommand } from './process-command.ts';
import { processOutput } from './process-output.ts';

type ProcessLauncher = (input: ProcessLaunch, usage: CommandUsageObservation) => ProcessChild;

function launchThroughPipes(input: ProcessLaunch, usage: CommandUsageObservation): ProcessChild {
    return launchPipeProcess(input, {
        now: process.hrtime.bigint,
        usage,
        spawn(launch) {
            return spawn(launch.request.command[0], launch.arguments, {
                cwd: launch.request.cwd,
                env: launch.environment,
                detached: true,
                stdio: [ 'pipe', 'pipe', 'pipe' ]
            });
        }
    });
}

async function terminalLauncher(): Promise<ProcessLauncher> {
    const terminal = await import('node-pty');
    return function launchThroughTerminal(input, usage) {
        return launchTerminalProcess(input, {
            now: process.hrtime.bigint,
            usage,
            spawn(launch) {
                if (launch.request.kind !== 'pty') {
                    throw new TypeError('Terminal execution requires PTY options.');
                }
                return terminal.spawn(launch.request.command[0], Array.from(launch.arguments), {
                    cwd: launch.request.cwd,
                    env: launch.environment,
                    name: launch.request.name,
                    cols: launch.request.columns,
                    rows: launch.request.rows
                });
            }
        });
    };
}

const unobserved = observeCommandUsage({
    availability: 'unavailable',
    reason: 'The launcher warm-up is not measured.'
});
const discardedOutputBytes = 0;

function warmupLaunch(request: ProcessCommand): ProcessLaunch {
    return {
        request: { ...request, command: [ '/bin/sh' ], cwd: '/' },
        arguments: [ '-c', ':' ],
        environment: {},
        output: processOutput(request.kind, discardedOutputBytes)
    };
}

async function warmLauncher(launcher: ProcessLauncher, request: ProcessCommand): Promise<void> {
    await Promise.allSettled([ launcher(warmupLaunch(request), unobserved).exit ]);
}

function isProcessGroupRunning(pid: number): boolean {
    try {
        return process.kill(-pid, 0);
    } catch (error: unknown) {
        return !(error instanceof Error) || Reflect.get(error, 'code') !== 'ESRCH';
    }
}

async function commandUsageSource(): Promise<CommandUsageSource> {
    const access = await openChildrenUsage();
    return access.availability === 'available' ? { ...access, isGroupRunning: isProcessGroupRunning } : access;
}

export async function prepareProcessLauncher(request: ProcessCommand): Promise<(input: ProcessLaunch) => ProcessChild> {
    const launcher = request.kind === 'pipes' ? launchThroughPipes : await terminalLauncher();
    await warmLauncher(launcher, request);
    const usage = observeCommandUsage(await commandUsageSource());
    return function launchCommand(input) {
        return launcher(input, usage);
    };
}
