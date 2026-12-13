import assert from 'node:assert/strict';
import { copyFile, cp, mkdir, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { findPackageJSON } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod/v4';

const checkout = new URL('../../', import.meta.url);
const buildSource = fileURLToPath(new URL('target/package-build/source/', checkout));
const checkoutModules = fileURLToPath(new URL('node_modules/', checkout));
const configurationModule = new URL('packtory.config.js', checkout);
const measuredPackages = new Set([
    '@overkill-dev/test',
    '@overkill-dev/engine',
    '@overkill-dev/run',
    '@overkill-dev/type-test'
]);

const rootsSchema = z.record(
    z.string(),
    z.object({
        javaScript: z.string().endsWith('.js'),
        declarationFile: z.string().nullable().default(null)
    })
);
const modulesSchema = z.array(z.object({ export: z.string(), root: z.string() }));
const executablesSchema = z.array(z.object({ name: z.string(), root: z.string() }));
const packageInterfaceSchema = z
    .object({
        modules: modulesSchema,
        executables: executablesSchema.default([])
    });
const additionalFilesSchema = z.array(z.object({ inputFilePath: z.string(), targetFilePath: z.string() }));
const packageSchema = z.object({
    name: z.string(),
    roots: rootsSchema,
    defaultModuleRoot: z.string().default('main'),
    packageInterface: packageInterfaceSchema
        .nullable()
        .default(null),
    additionalFiles: additionalFilesSchema
});

const mainPackageManifestSchema = z.object({
    name: z.string(),
    version: z.string(),
    dependencies: z.record(z.string(), z.string())
});
const commonPackageSettingsSchema = z.object({
    mainPackageManifest: mainPackageManifestSchema
});
const configuration2Schema = z.object({
    packages: z.array(packageSchema),
    commonPackageSettings: commonPackageSettingsSchema
});
const configurationSchema = z.object({
    configuration: configuration2Schema
});

type BuildPackage = Readonly<z.infer<typeof packageSchema>>;
type BuildEntry = Readonly<BuildPackage['roots'][string]>;
type BuildAsset = Readonly<BuildPackage['additionalFiles'][number]>;

async function linkDependency(modules: string, name: string, source: string): Promise<void> {
    const target = join(modules, name);
    await mkdir(dirname(target), { recursive: true });
    await symlink(source, target, 'dir');
}

async function linkFixturePackages(modules: string): Promise<void> {
    const packages = [
        [ 'react', findPackageJSON('react', import.meta.url) ],
        [ 'react-introspect', findPackageJSON('react-introspect', import.meta.url) ],
        [ '@types/react', findPackageJSON('@types/react', import.meta.url) ],
        [ 'tstyche', findPackageJSON('tstyche', import.meta.url) ]
    ] as const;
    await Promise.all(packages.map(async function linkFixture([ name, manifest ]) {
        assert.ok(manifest !== undefined, `Missing benchmark fixture dependency ${name}.`);
        await linkDependency(modules, name, dirname(manifest));
    }));
}

function packageRoot(spec: BuildPackage, name: string): BuildEntry {
    const root = spec.roots[name];
    if (root === undefined) {
        throw new Error(`Missing build entry ${spec.name}/${name}.`);
    }
    return root;
}

async function exposeBuildPackage(
    modules: string,
    build: string,
    version: string,
    spec: BuildPackage
): Promise<void> {
    const directory = join(modules, spec.name);
    await mkdir(directory, { recursive: true });
    await symlink(build, join(directory, 'build'), 'dir');
    const exported = spec.packageInterface?.modules ?? [ { export: '.', root: spec.defaultModuleRoot } ];
    const exports = Object.fromEntries(exported.map(function exportModule(entry) {
        const root = packageRoot(spec, entry.root);
        return [ entry.export, {
            ...root.declarationFile === null ? {} : { types: `./build/${root.declarationFile}` },
            import: `./build/${root.javaScript}`
        } ];
    }));
    await writeFile(
        join(directory, 'package.json'),
        JSON.stringify({ name: spec.name, version, type: 'module', exports })
    );
}

async function copyBuildAsset(build: string, asset: BuildAsset): Promise<void> {
    const target = join(build, asset.targetFilePath);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(asset.inputFilePath, target);
}

async function readPerformanceBuild(): Promise<{
    readonly name: string;
    readonly version: string;
    readonly dependencies: readonly string[];
    readonly packages: readonly BuildPackage[];
}> {
    const { configuration } = configurationSchema.parse(await import(configurationModule.href));
    const { name, version, dependencies } = configuration.commonPackageSettings.mainPackageManifest;
    const packages = configuration.packages.filter(function (spec) {
        return measuredPackages.has(spec.name);
    });
    if (packages.length !== measuredPackages.size) {
        throw new Error('Missing local Overkill packages for benchmarks.');
    }
    return { name, version, dependencies: Object.keys(dependencies), packages };
}

type PerformanceEntryPoints = { readonly cli: string; readonly rootImport: string; };

function resolveEntryPoints(build: string, packages: readonly BuildPackage[]): PerformanceEntryPoints {
    const test = packages.find(function (spec) {
        return spec.name === '@overkill-dev/test';
    });
    assert.ok(test !== undefined, 'Missing local Overkill test package for benchmarks.');
    assert.ok(test.packageInterface !== null, 'Missing local Overkill test package interface for benchmarks.');
    const executable = test.packageInterface.executables.find(function (entry) {
        return entry.name === 'overkill';
    });
    const root = test.packageInterface.modules.find(function (entry) {
        return entry.export === '.';
    });
    if (executable === undefined || root === undefined) {
        throw new Error('Missing local Overkill build entries for benchmarks.');
    }
    return {
        cli: join(build, packageRoot(test, executable.root).javaScript),
        rootImport: pathToFileURL(join(build, packageRoot(test, root.root).javaScript)).href
    };
}

export async function preparePerformancePackages(
    workspace: string,
    needsCompiler: boolean,
    needsRecursiveFixture: boolean
): Promise<PerformanceEntryPoints> {
    const modules = join(workspace, 'node_modules');
    const build = join(workspace, 'build', 'source');
    const { name, version, dependencies, packages } = await readPerformanceBuild();
    const entryPoints = resolveEntryPoints(build, packages);
    const assets = packages
        .flatMap(function (spec) {
            return spec.additionalFiles;
        })
        .filter(function (asset) {
            return asset.targetFilePath !== 'readme.md';
        });
    await cp(buildSource, build, { recursive: true });
    await writeFile(join(build, 'package.json'), JSON.stringify({ name, version, type: 'module' }));
    await Promise.all([
        ...packages.map(async function (spec) {
            return exposeBuildPackage(modules, build, version, spec);
        }),
        ...assets.map(async function (asset) {
            return copyBuildAsset(build, asset);
        }),
        ...dependencies.map(async function (dependency) {
            return linkDependency(modules, dependency, join(checkoutModules, dependency));
        }),
        ...needsRecursiveFixture ? [ linkFixturePackages(modules) ] : [],
        ...needsCompiler
            ? [ 'typescript-beta', '@types/node' ].map(async function (dependency) {
                return linkDependency(modules, dependency, join(checkoutModules, dependency));
            })
            : []
    ]);
    return entryPoints;
}
