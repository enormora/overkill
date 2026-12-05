import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analysisOwnerMonitorUrl, analysisOwnerPipe } from './analysis-owner-monitor.entry-point.ts';
import { preparePrivateCompileCacheDirectory } from './node-compile-cache.ts';

export const analysisProcessGroupArgument = '--own-analysis-group';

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
    const owner = spawn(process.execPath, [
        fileURLToPath(analysisOwnerMonitorUrl),
        String(process.pid)
    ], { stdio: [ analysisOwnerPipe, 'ignore', 'ignore' ] });
    await new Promise<void>(function monitorStarted(resolve, reject) {
        owner.once('spawn', resolve);
        owner.once('error', reject);
    });
    owner.unref();
}
