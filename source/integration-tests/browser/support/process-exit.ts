import { execFile } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';

const pollMilliseconds = 100;
const maximumPolls = 50;

async function readProcessState(processId: number): Promise<string> {
    return await new Promise(function readState(resolve, reject) {
        execFile('/bin/ps', [ '-o', 'stat=', '-p', String(processId) ], { timeout: 5000 }, function stateRead(
            error,
            state,
            standardError
        ) {
            if (error === null) {
                resolve(state.trim());
            } else if (error.code === 1 && state.trim() === '' && standardError.trim() === '') {
                resolve('');
            } else {
                reject(new Error(`The process state for ${String(processId)} could not be read.`, { cause: error }));
            }
        });
    });
}

async function isRunning(processId: number): Promise<boolean> {
    const state = await readProcessState(processId);
    return state !== '' && !state.startsWith('Z');
}

async function selectRunningProcesses(processIds: readonly number[]): Promise<readonly number[]> {
    const running = await Promise.all(processIds.map(isRunning));
    return processIds.filter(function stillRunning(_processId, index) {
        return running[index] === true;
    });
}

export async function awaitProcessExit(processIds: readonly number[]): Promise<readonly number[]> {
    let running = await selectRunningProcesses(processIds);
    for (let poll = 0; poll < maximumPolls && running.length > 0; poll += 1) {
        await wait(pollMilliseconds);
        running = await selectRunningProcesses(processIds);
    }
    return running;
}
