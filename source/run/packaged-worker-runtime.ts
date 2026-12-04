import { readFile, realpath } from 'node:fs/promises';
// eslint-disable-next-line node/no-unsupported-features/node-builtins -- Node 26 resolves package metadata for import-only exports.
import { findPackageJSON } from 'node:module';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readProcessEnvironment } from './node-host-readers.ts';
import { readPackagedWorkerArchive } from './packaged-worker-archive.ts';
import { installWorkerModuleHooks } from './worker-startup-modules.ts';
import { workerRuntimeModuleContexts } from './worker-runtime-module-contexts.ts';
import type { runTask } from './worker-pool-worker.ts';

type WorkerModule = {
    readonly authoring: unknown;
    readonly resources: unknown;
    readonly workerStartup: () => Promise<typeof runTask>;
};

const sdkName = '@overkill-dev/test';
const workerAssets = new URL('./worker-runtime-assets/', import.meta.url);
const bundleUrl = new URL('worker.mjs', workerAssets);
const mainFacade = new URL('worker-test.mjs', workerAssets);
const resourcesFacade = new URL('worker-resources.mjs', workerAssets);
const requiredWorkerAssets = [ 'worker.mjs', 'worker-test.mjs', 'worker-resources.mjs' ];

async function packageVersion(manifest: Readonly<URL> | string, name: string): Promise<string | null> {
    const metadata: unknown = JSON.parse(await readFile(manifest, 'utf8'));
    if (typeof metadata !== 'object' || metadata === null || Reflect.get(metadata, 'name') !== name) {
        return null;
    }
    const version: unknown = Reflect.get(metadata, 'version');
    return typeof version === 'string' ? version : null;
}

export async function resolveCompatibleSdk(cwd: string): Promise<string | null> {
    const runner = new URL('../package.json', import.meta.url);
    const sdk = findPackageJSON(sdkName, import.meta.url);
    const consumerSdk = findPackageJSON(sdkName, pathToFileURL(join(cwd, 'package.json')));
    if (sdk === undefined || consumerSdk === undefined) {
        return null;
    }
    const [ sdkPath, consumerPath, sdkVersion, runnerVersion ] = await Promise.all([
        realpath(sdk),
        realpath(consumerSdk),
        packageVersion(sdk, sdkName),
        packageVersion(runner, '@overkill-dev/run')
    ]);
    return sdkVersion !== null && sdkVersion === runnerVersion && sdkPath === consumerPath ? sdkPath : null;
}

type WorkerAssets = {
    readonly files: ReadonlyMap<string, Uint8Array>;
    readonly redirects: ReadonlyMap<string, string>;
};
type WorkerArchive = ReadonlyMap<string, Uint8Array>;
type PackagedWorkerAssets = WorkerAssets & { readonly bytecodeArchive: WorkerArchive | null; };
type WorkerRuntime = {
    readonly readPackagedWorkerExports: () => WorkerModule;
    readonly initializeWorkerRuntime: (archive: WorkerArchive | null) => Promise<typeof runTask>;
};

type ModuleContexts = ReadonlyMap<string, URL>;

function resolveModuleContextBase(owner: string, sdk: Readonly<URL>): URL | null {
    if (owner === 'run') {
        return new URL('../package.json', import.meta.url);
    }
    const manifest = findPackageJSON(`@overkill-dev/${owner}`, sdk);
    return manifest === undefined ? null : pathToFileURL(manifest);
}

export function moduleContexts(sdk: string, archive: ReadonlyMap<string, Uint8Array>): ModuleContexts | null {
    const sdkUrl = pathToFileURL(sdk);
    const contexts = new Map<string, URL>();
    const used = workerRuntimeModuleContexts.filter(function isArchived(context) {
        return archive.has(context.name);
    });
    for (const { name, owner, directory } of used) {
        const base = resolveModuleContextBase(owner, sdkUrl);
        if (base === null) {
            return null;
        }
        contexts.set(name, new URL(`${directory}.overkill-${name}`, base));
    }
    return contexts;
}

function assetModules(contents: ReadonlyMap<string, Uint8Array>, contexts: ModuleContexts, root: URL): WorkerAssets {
    const files = new Map<string, Uint8Array>();
    const redirects = new Map<string, string>();
    for (const [ name, source ] of contents) {
        const request = new URL(name, root);
        const context = contexts.get(name);
        files.set(context?.href ?? request.href, source);
        if (context !== undefined) {
            redirects.set(request.href, context.href);
        }
    }
    return { files, redirects };
}

function assetRequest(specifier: string, parent: string | undefined): URL | null {
    if (isAbsolute(specifier)) {
        return pathToFileURL(specifier);
    }
    return specifier.startsWith('.') || specifier.startsWith('file:') ? URL.parse(specifier, parent) : null;
}

function resolveAsset(specifier: string, parent: string | undefined, assets: WorkerAssets): string | null {
    const request = assetRequest(specifier, parent);
    if (request === null) {
        return null;
    }
    const url = assets.redirects.get(request.href) ?? request.href;
    return assets.files.has(url) ? url : null;
}

function moduleFormat(url: string): 'commonjs' | 'module' {
    return url.endsWith('.cjs') ? 'commonjs' : 'module';
}

function installAssetHooks(assets: WorkerAssets): ReturnType<typeof installWorkerModuleHooks> {
    return installWorkerModuleHooks({
        resolve(specifier, context, next) {
            const url = resolveAsset(specifier, context.parentURL, assets);
            return url === null ? next(specifier, context) : { url, format: moduleFormat(url), shortCircuit: true };
        },
        load(url, context, next) {
            const source = assets.files.get(url);
            return source === undefined
                ? next(url, context)
                : { format: moduleFormat(url), source, shortCircuit: true };
        }
    });
}

export function installPackagedRuntimeHooks(
    contents: ReadonlyMap<string, Uint8Array>,
    contexts: ModuleContexts,
    root: URL
): ReturnType<typeof installWorkerModuleHooks> {
    return installAssetHooks(assetModules(contents, contexts, root));
}

export function installPackagedSdkRoutes(
    routes: ReadonlyMap<string, string>
): ReturnType<typeof installWorkerModuleHooks> {
    return installWorkerModuleHooks({
        resolve(specifier, context, next) {
            const result = next(specifier, context);
            const facade = routes.get(result.url);
            return facade === undefined ? result : { ...result, url: facade, format: 'module' };
        }
    });
}

function installSdkRoutes(resolve: (specifier: string) => string): void {
    installPackagedSdkRoutes(
        new Map([
            [ resolve(sdkName), mainFacade.href ],
            [ resolve(`${sdkName}/resources`), resourcesFacade.href ]
        ])
    );
}

async function resolveWorkerAssets(cwd: string): Promise<PackagedWorkerAssets | null> {
    const archive = await readPackagedWorkerArchive();
    const missingAsset = requiredWorkerAssets.some(function isMissing(name) {
        return !archive.has(name);
    });
    if (missingAsset) {
        return null;
    }
    const sdk = await resolveCompatibleSdk(cwd);
    const context = sdk === null ? null : moduleContexts(sdk, archive);
    return context === null ? null : {
        ...assetModules(archive, context, workerAssets),
        bytecodeArchive: archive.has('worker.cjs') ? archive : null
    };
}

function isWorkerModule(value: unknown): value is WorkerModule {
    return typeof value === 'object' && value !== null && typeof Reflect.get(value, 'workerStartup') === 'function' &&
        Object.hasOwn(value, 'authoring') && Object.hasOwn(value, 'resources');
}

async function loadWorkerBytecode(archive: WorkerArchive): Promise<unknown> {
    const { evaluatePackagedRuntime } = await import('./evaluate-runtime-bytecode.ts');
    return await evaluatePackagedRuntime(archive, workerAssets, 'worker');
}

function createWorkerRuntime(): WorkerRuntime {
    let activeWorker: WorkerModule | null = null;
    return {
        readPackagedWorkerExports(): WorkerModule {
            if (activeWorker === null) {
                throw new Error('Packaged worker is unavailable.');
            }
            return activeWorker;
        },
        async initializeWorkerRuntime(archive: WorkerArchive | null): Promise<typeof runTask> {
            const runtime: unknown = await (archive === null ? import(bundleUrl.href) : loadWorkerBytecode(archive));
            if (!isWorkerModule(runtime)) {
                throw new Error('Invalid packaged worker runtime.');
            }
            const execute = await runtime.workerStartup();
            installSdkRoutes(import.meta.resolve);
            activeWorker = runtime;
            return execute;
        }
    };
}

const workerRuntime = createWorkerRuntime();

async function activatePackagedWorker(assets: PackagedWorkerAssets): Promise<typeof runTask> {
    const hooks = installAssetHooks(assets);
    try {
        return await workerRuntime.initializeWorkerRuntime(assets.bytecodeArchive);
    } catch (error: unknown) {
        hooks.deregister();
        throw error;
    }
}

async function readOptionalWorkerAssets(cwd: string): Promise<PackagedWorkerAssets | null> {
    try {
        return await resolveWorkerAssets(cwd);
    } catch {
        return null;
    }
}

async function loadPackagedWorkerRuntime(cwd: string): Promise<typeof runTask | null> {
    if (readProcessEnvironment(process).NODE_V8_COVERAGE !== undefined) {
        return null;
    }
    const assets = await readOptionalWorkerAssets(cwd);
    return assets === null ? null : await activatePackagedWorker(assets);
}

export const packagedWorkerRuntime = {
    readPackagedWorkerExports: workerRuntime.readPackagedWorkerExports,
    loadPackagedWorkerRuntime
};
