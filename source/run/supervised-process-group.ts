import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { clearTimeout as clearTimer, setTimeout as startTimer } from 'node:timers';
import { fileURLToPath } from 'node:url';
import { analysisOwnerMonitorUrl, analysisOwnerPipe } from './analysis-owner-monitor.entry-point.ts';
import { preparePrivateCompileCacheDirectory } from './node-compile-cache.ts';

export const analysisProcessGroupArgument = '--own-analysis-group';
const monitorStartupMilliseconds = 5000;

export async function analysisCompileEnvironment(
    analysis: boolean,
    environment: Readonly<Record<string, string>>
): Promise<Readonly<Record<string, string>>> {
    if (!analysis) {
        return environment;
    }
    const directory = await preparePrivateCompileCacheDirectory('overkill-analysis-compile-cache', environment);
    return directory === null ? environment : { ...environment, NODE_COMPILE_CACHE: directory };
}

export async function startAnalysisOwnerMonitor(): Promise<void> {
    const startup = new AbortController();
    const deadline = startTimer(function abortMonitorStartup() {
        startup.abort();
    }, monitorStartupMilliseconds);
    try {
        const owner = spawn(process.execPath, [
            fileURLToPath(analysisOwnerMonitorUrl),
            String(process.pid)
        ], { signal: startup.signal, stdio: [ analysisOwnerPipe, 'ignore', 'ignore' ] });
        await once(owner, 'spawn');
        owner.unref();
    } finally {
        clearTimer(deadline);
    }
}
