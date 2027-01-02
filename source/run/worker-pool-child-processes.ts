import { threadId } from 'node:worker_threads';
import type { RunnerError } from '../engine/run-result.ts';
import { createStoredValue } from '../stored-value.ts';
import { drainWorkerBroadcast, openWorkerBroadcast } from './worker-broadcast.ts';
import {
    killProcess,
    reportWorkerChildProcesses,
    trackWorkerChildProcesses,
    type WorkerChildProcessReport
} from './worker-child-processes.ts';

const broadcastName = 'overkill:worker-child-processes';
const reportsThreadChildProcesses = createStoredValue(false);

function broadcastWorkerChildProcess(report: WorkerChildProcessReport): void {
    const channel = openWorkerBroadcast(broadcastName);
    try {
        channel.postMessage(report);
    } finally {
        channel.close();
    }
}

export function reportThreadChildProcesses(): void {
    if (!reportsThreadChildProcesses.read()) {
        reportsThreadChildProcesses.write(true);
        reportWorkerChildProcesses(threadId, broadcastWorkerChildProcess);
    }
}

export type WorkerPoolChildProcesses = {
    readonly close: () => void;
    readonly endWorker: (worker: number) => void;
    readonly takeErrors: () => readonly RunnerError[];
};

export function observeWorkerPoolChildProcesses(): WorkerPoolChildProcesses {
    const channel = openWorkerBroadcast(broadcastName);
    channel.unref();
    const childProcesses = trackWorkerChildProcesses(killProcess);
    const errors: RunnerError[] = [];
    channel.addEventListener('message', function receiveReport(event) {
        childProcesses.receive(event.data);
    });
    return {
        close() {
            channel.close();
        },
        endWorker(worker) {
            drainWorkerBroadcast(channel, childProcesses.receive);
            errors.push(...childProcesses.terminate(worker));
        },
        takeErrors() {
            return errors.splice(0);
        }
    };
}
