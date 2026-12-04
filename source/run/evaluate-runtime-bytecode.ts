import { hash } from 'node:crypto';
import Module, { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cachedDataVersionTag } from 'node:v8';
import { Script } from 'node:vm';

type RuntimeArchive = ReadonlyMap<string, Uint8Array>;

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
