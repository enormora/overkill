import { fileURLToPath, pathToFileURL } from 'node:url';

export function integrationSdkEntryPoint(moduleName: string): URL {
    return new URL(`../packages/${moduleName}.ts`, import.meta.url);
}

export const integrationSdkCli = fileURLToPath(integrationSdkEntryPoint('test/overkill.entry-point'));

export function integrationFixtureUrl(sourcePath: string): URL {
    return pathToFileURL(sourcePath);
}
