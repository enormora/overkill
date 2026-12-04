import { fileURLToPath } from 'node:url';

export const analysisOwnerPipe = 4;
export const analysisOwnerMonitorUrl = import.meta.url;

export function signalAnalysisGroup(group: number): boolean {
    try {
        return process.kill(-group, 'SIGKILL');
    } catch (error: unknown) {
        if (error instanceof Error && Reflect.get(error, 'code') === 'ESRCH') {
            return false;
        }
        throw error;
    }
}

function monitorAnalysisOwner(groupArgument: string | undefined): void {
    const group = Number(groupArgument);
    if (!Number.isSafeInteger(group) || group <= 1) {
        throw new TypeError('Invalid analysis process group.');
    }
    process.stdin.once('end', function terminateUnownedAnalysis() {
        signalAnalysisGroup(group);
    });
    process.stdin.resume();
}

const [ , entryPoint, group ] = process.argv;
if (entryPoint === fileURLToPath(analysisOwnerMonitorUrl)) {
    monitorAnalysisOwner(group);
}
