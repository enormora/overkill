import { extname, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readProcessEnvironment } from '../run/node-host-readers.ts';

const integrationBuild = readProcessEnvironment(process).OVERKILL_INTEGRATION_BUILD;

export const integrationSdkBuild = integrationBuild === undefined
    ? null
    : pathToFileURL(`${resolve(integrationBuild, 'source/packages')}${sep}`);

export function integrationSdkEntryPoint(moduleName: string): URL {
    const packages = integrationSdkBuild ?? new URL('../packages/', import.meta.url);
    const extension = integrationSdkBuild === null ? extname(import.meta.url) : '.js';
    return new URL(`${moduleName}${extension}`, packages);
}

export const integrationSdkCli = fileURLToPath(integrationSdkEntryPoint('test/overkill.entry-point'));

export function integrationFixturePath(sourcePath: string): string {
    if (integrationBuild === undefined) {
        return sourcePath;
    }

    return relative(process.cwd(), resolve(integrationBuild, sourcePath.replace(/\.ts$/u, '.js'))).split(sep).join('/');
}

export function integrationFixtureUrl(sourcePath: string): URL {
    return pathToFileURL(integrationFixturePath(sourcePath));
}
