import { fork } from 'node:child_process';
import { analysisOwnerPipe, signalAnalysisGroup } from './analysis-owner-monitor.entry-point.ts';
import { currentExecutionSession } from './execution-session-context.ts';
import type { SupervisedChildProcess } from './supervised-child-process.ts';

type ChildForkOptions = {
    readonly cwd: string;
    readonly env: Readonly<Record<string, string>>;
    readonly execArgv: readonly string[];
    readonly stdio: readonly ['ignore', 'pipe', 'pipe', 'ipc'];
    readonly detached?: boolean;
};

export function forkSupervisedChildProcess(
    modulePath: string,
    childArguments: readonly string[],
    options: ChildForkOptions
): SupervisedChildProcess {
    const ownsGroup = options.detached === true;
    const child = fork(modulePath, Array.from(childArguments), {
        cwd: options.cwd,
        env: options.env,
        execArgv: Array.from(options.execArgv),
        serialization: currentExecutionSession() === null ? 'json' : 'advanced',
        detached: ownsGroup,
        stdio: ownsGroup ? [ ...options.stdio, 'pipe' ] : Array.from(options.stdio)
    });

    let groupClosed = false;
    let groupTerminated = false;
    child.once('close', function releaseGroup() {
        groupClosed = true;
    });
    child.once('exit', function releaseOwnerPipe() {
        child.stdio[analysisOwnerPipe]?.destroy();
    });
    function terminateOwnedGroup(): boolean {
        if (groupClosed || groupTerminated || child.pid === undefined) {
            return false;
        }
        groupTerminated = signalAnalysisGroup(child.pid);
        return groupTerminated;
    }

    return {
        ...ownsGroup ? { ownsProcessGroup: true } as const : {},
        closeTransport() {
            child.stdio[analysisOwnerPipe]?.destroy();
            child.stdout?.destroy();
            child.stderr?.destroy();
            if (child.connected) {
                child.disconnect();
            }
            child.unref();
        },
        get exitCode() {
            return child.exitCode;
        },
        launchEnvironmentKeys: Object.keys(options.env),
        kill(signal) {
            if (ownsGroup) {
                return terminateOwnedGroup();
            }
            return child.exitCode === null && child.signalCode === null && child.kill(signal);
        },
        on(...registration) {
            const [ event, listener ] = registration;

            if (event === 'error') {
                return child.on(event, listener);
            }

            if (event === 'message') {
                return child.on(event, listener);
            }

            return child.on(event, listener);
        },
        get pid() {
            return child.pid;
        },
        send(message) {
            return child.send(message);
        },
        get signalCode() {
            return child.signalCode;
        },
        stderr: child.stderr,
        stdout: child.stdout
    };
}
