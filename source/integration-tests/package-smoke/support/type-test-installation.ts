import { cp, mkdir, symlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { sealConsumerDependencies } from './consumer-resolution-boundary.ts';

const installedPackages = {
    engine: [ 'engine', 'type-test' ],
    runner: [ 'engine', 'run', 'type-test' ],
    cli: [ 'engine', 'run', 'test', 'type-test' ]
} as const;
export type TypeTestInstallation = keyof typeof installedPackages;

const packageSmokeDirectory = resolve('target/package-smoke');

function installationDirectory(installation: TypeTestInstallation): string {
    return join(packageSmokeDirectory, 'type-test-installations', installation);
}

function installedModules(installation: TypeTestInstallation): string {
    return join(installationDirectory(installation), 'node_modules');
}

async function installWithHoistedDependencies(name: string, modules: string): Promise<void> {
    const packedPackage = join(packageSmokeDirectory, 'node_modules/@overkill-dev', name);
    const vendoredDependencies = join(packedPackage, 'node_modules');
    await cp(vendoredDependencies, modules, { recursive: true });
    await cp(packedPackage, join(modules, '@overkill-dev', name), {
        recursive: true,
        filter(source) {
            return source !== vendoredDependencies;
        }
    });
}

async function prepareInstallation(installation: TypeTestInstallation): Promise<void> {
    const modules = installedModules(installation);
    await mkdir(modules, { recursive: true });
    const packageNames = installedPackages[installation];
    for (const name of packageNames) {
        await installWithHoistedDependencies(name, modules);
    }
    await sealConsumerDependencies(installationDirectory(installation));
}

export async function prepareTypeTestInstallations(): Promise<void> {
    await prepareInstallation('engine');
    await prepareInstallation('runner');
    await prepareInstallation('cli');
}

export async function linkTypeTestInstallation(installation: TypeTestInstallation, directory: string): Promise<void> {
    await symlink(installedModules(installation), join(directory, 'node_modules'), 'dir');
}

export async function copyTypeTestInstallation(installation: TypeTestInstallation, directory: string): Promise<void> {
    await cp(installedModules(installation), join(directory, 'node_modules'), { recursive: true });
}
