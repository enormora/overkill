import { ChildProcess } from 'node:child_process';
import { channel } from 'node:diagnostics_channel';
import { z } from 'zod/v4';
import type { RunnerError } from '../engine/run-result.ts';

const reportKind = 'overkill-worker-child-process';
const reportSchema = z.strictObject({
    kind: z.literal(reportKind),
    worker: z.int(),
    pid: z.int().positive(),
    state: z.enum([ 'started', 'exited' ])
});
export type WorkerChildProcessReport = Readonly<z.output<typeof reportSchema>>;

const processEvent = z.object({ process: z.instanceof(ChildProcess) });

export function reportWorkerChildProcesses(
    worker: number,
    report: (change: WorkerChildProcessReport) => void
): void {
    channel('child_process').subscribe(function reportChildProcess(message) {
        const event = processEvent.safeParse(message);
        if (!event.success) {
            return;
        }
        const child = event.data.process;
        queueMicrotask(function reportStart() {
            const { pid } = child;
            if (pid === undefined) {
                return;
            }
            report({ kind: reportKind, worker, pid, state: 'started' });
            child.once('exit', function reportExit() {
                report({ kind: reportKind, worker, pid, state: 'exited' });
            });
        });
    });
}

export type WorkerChildProcesses = {
    readonly receive: (message: unknown) => void;
    readonly terminate: (worker: number) => readonly RunnerError[];
};

function isMissingProcess(error: unknown): boolean {
    return error instanceof Error && Reflect.get(error, 'code') === 'ESRCH';
}

function survivingProcessError(pid: number, cause: unknown): RunnerError {
    return {
        attributedTo: null,
        attributedToAttempt: null,
        attributedToWork: null,
        cause,
        diagnostics: [ { label: 'pid', value: String(pid) } ],
        message: `Child process ${pid} could not be stopped after its worker ended.`,
        subtype: 'crash'
    };
}

export function trackWorkerChildProcesses(kill: (pid: number) => void): WorkerChildProcesses {
    const running = new Map<number, Set<number>>();

    function terminateProcess(pid: number): readonly RunnerError[] {
        try {
            kill(pid);
            return [];
        } catch (error: unknown) {
            return isMissingProcess(error) ? [] : [ survivingProcessError(pid, error) ];
        }
    }

    return {
        receive(message) {
            const report = reportSchema.safeParse(message);
            if (!report.success) {
                return;
            }
            const { worker, pid, state } = report.data;
            const children = running.get(worker) ?? new Set();
            if (state === 'started') {
                children.add(pid);
            } else {
                children.delete(pid);
            }
            running.set(worker, children);
        },
        terminate(worker) {
            const children = Array.from(running.get(worker) ?? []);
            running.delete(worker);
            return children.flatMap(terminateProcess);
        }
    };
}

export function killProcess(pid: number): void {
    process.kill(pid, 'SIGKILL');
}
