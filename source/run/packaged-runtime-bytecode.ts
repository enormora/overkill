import { hash } from 'node:crypto';
import Module, { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cachedDataVersionTag } from 'node:v8';
import { Script } from 'node:vm';
import { readProcessEnvironment } from './node-host-readers.ts';
import { readPackagedRuntimeArchive } from './packaged-worker-archive.ts';
import { installPackagedRuntimeHooks, moduleContexts, resolveCompatibleSdk } from './packaged-worker-runtime.ts';
import { canShareStartupModules } from './worker-compile-cache.ts';

type RuntimeArchive = ReadonlyMap<string, Uint8Array>;
type RuntimeLocation = {
    readonly archive: URL;
    readonly root: URL;
    readonly name: string;
};
type ActivatedRuntime = { readonly archive: RuntimeArchive; readonly exports: unknown; };

export function canActivatePackagedRuntime(): boolean {
    return readProcessEnvironment(process).NODE_V8_COVERAGE === undefined && canShareStartupModules();
}

function readBytecode(
    bytes: Uint8Array | undefined,
    manifest: Readonly<Record<string, unknown>>
): Buffer | undefined {
    if (bytes === undefined || manifest.version !== cachedDataVersionTag()) {
        return undefined;
    }
    const encoded = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const bytecode = manifest.encoding === 'base64' ? Buffer.from(encoded.toString('ascii'), 'base64') : encoded;
    return manifest.bytecode === hash('sha256', bytecode) ? bytecode : undefined;
}

function isManifest(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null;
}

function compileRuntime(archive: RuntimeArchive, filename: string, name: string): Script {
    const manifest: unknown = JSON.parse(Buffer.from(archive.get(`${name}-manifest.json`) ?? []).toString('utf8'));
    const source = archive.get(`${name}.cjs`);
    if (!isManifest(manifest) || source === undefined || manifest.source !== hash('sha256', source)) {
        throw new TypeError('Invalid packaged runtime source.');
    }
    return new Script(Module.wrap(Buffer.from(source).toString('utf8')), {
        filename,
        cachedData: readBytecode(archive.get(`${name}-bytecode.blob`), manifest)
    });
}

export async function evaluatePackagedRuntime(archive: RuntimeArchive, root: URL, name: string): Promise<unknown> {
    const filename = fileURLToPath(new URL(`${name}.cjs`, root));
    const wrapper: unknown = compileRuntime(archive, filename, name).runInThisContext();
    const commonJs: { readonly exports: unknown; } = { exports: {} };
    if (typeof wrapper !== 'function') {
        throw new TypeError('Invalid packaged runtime module.');
    }
    Reflect.apply(wrapper, undefined, [
        commonJs.exports,
        createRequire(filename),
        commonJs,
        filename,
        dirname(filename)
    ]);
    return await commonJs.exports;
}

export async function activatePackagedRuntime(
    cwd: string,
    runtime: RuntimeLocation,
    setup: Pick<DisposableStack, 'defer'>
): Promise<ActivatedRuntime | null> {
    const archive = await readPackagedRuntimeArchive(runtime.archive);
    const sdk = await resolveCompatibleSdk(cwd);
    const contexts = sdk === null ? null : moduleContexts(sdk, archive);
    if (contexts === null) {
        return null;
    }
    const hooks = installPackagedRuntimeHooks(archive, contexts, runtime.root);
    setup.defer(hooks.deregister.bind(hooks));
    return { archive, exports: await evaluatePackagedRuntime(archive, runtime.root, runtime.name) };
}
