import { constants, enableCompileCache, flushCompileCache } from 'node:module';
import { privateCacheDirectory } from '../private-cache-directory.ts';

type CompileCacheEnvironment = Readonly<Record<string, string | undefined>>;

export async function preparePrivateCompileCacheDirectoryUsing(
    name: string,
    environment: CompileCacheEnvironment,
    openDirectory: typeof privateCacheDirectory
): Promise<string | null> {
    if (
        environment.NODE_COMPILE_CACHE !== undefined || environment.NODE_DISABLE_COMPILE_CACHE === '1' ||
        environment.NODE_V8_COVERAGE !== undefined
    ) {
        return null;
    }
    try {
        return await openDirectory(name);
    } catch {
        return null;
    }
}

export async function preparePrivateCompileCacheDirectory(
    name: string,
    environment: CompileCacheEnvironment
): Promise<string | null> {
    return await preparePrivateCompileCacheDirectoryUsing(name, environment, privateCacheDirectory);
}

export const { DISABLED: nodeCompileCacheDisabled, FAILED: nodeCompileCacheFailed } = constants.compileCacheStatus;

export function enableNodeCompileCache(directory: string, readOnly: boolean): ReturnType<typeof enableCompileCache> {
    const options = { directory, readOnly };
    return enableCompileCache(options);
}

export async function enableHostedWorkerCompileCache(environment: CompileCacheEnvironment): Promise<void> {
    const directory = await preparePrivateCompileCacheDirectory('overkill-hosted-worker-compile-cache', environment);
    if (directory !== null) {
        enableNodeCompileCache(directory, false);
    }
}

export function flushNodeCompileCache(): void {
    flushCompileCache();
}
