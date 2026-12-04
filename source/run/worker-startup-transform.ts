// eslint-disable-next-line node/no-unsupported-features/node-builtins -- Match native TypeScript source offsets.
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parentPort, Worker, type MessagePort as WorkerMessagePort } from 'node:worker_threads';
import {
    maximumStartupBytes,
    installWorkerModuleHooks,
    readStartupModuleSource,
    shareStartupSources,
    type StartupModuleArchive,
    type StartupModuleSource,
    type WorkerStartupModules
} from './worker-startup-modules.ts';

const frameworkRoot = new URL('../', import.meta.url);

function frameworkTypeScriptUrl(key: string, format: StartupModuleSource['format']): string | null {
    const separator = key.indexOf(':');
    const urlOffset = separator + 1;
    if (format !== 'module-typescript' || !key.startsWith(frameworkRoot.href, urlOffset)) {
        return null;
    }
    return key.slice(urlOffset, urlOffset + Number(key.slice(0, separator)));
}

function hasFrameworkTypeScript(archive: StartupModuleArchive): boolean {
    for (const [ key, source ] of archive.sources) {
        if (frameworkTypeScriptUrl(key, source.format) !== null) {
            return true;
        }
    }
    return false;
}

function stripArchivedSource(source: StartupModuleSource, sourceUrl: string): StartupModuleSource {
    try {
        const { bytes } = source;
        const original = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const stripped = stripTypeScriptTypes(original.toString('utf8'), { mode: 'strip', sourceUrl });
        return { format: 'module', bytes: Buffer.from(stripped) };
    } catch {
        return source;
    }
}

export async function withStrippedWorkerStartupSources<Result>(load: () => Promise<Result>): Promise<Result> {
    const hooks = installWorkerModuleHooks({
        load(url, context, next) {
            const result = next(url, context);
            if (result.format !== 'module-typescript' || !url.startsWith(frameworkRoot.href)) {
                return result;
            }
            const source = readStartupModuleSource(url, result);
            if (source === null) {
                return result;
            }
            const stripped = stripArchivedSource(source, url);
            return stripped === source ? result : { ...result, format: stripped.format, source: stripped.bytes };
        }
    });
    try {
        return await load();
    } finally {
        hooks.deregister();
    }
}

function stripArchive(archive: StartupModuleArchive, maximumBytes: number): StartupModuleArchive {
    const replacements = new Map<string, StartupModuleSource>();
    const sources = Array.from(archive.sources, function convert([ key, { format, offset, length } ]) {
        const source = { format, bytes: new Uint8Array(archive.bytes, offset, length) };
        const url = frameworkTypeScriptUrl(key, format);
        if (url === null) {
            return [ key, source ] as const;
        }
        const region = `${offset}:${length}:${url}`;
        const stripped = replacements.get(region) ?? stripArchivedSource(source, url);
        replacements.set(region, stripped);
        return [ key, stripped ] as const;
    });
    return shareStartupSources(archive.resolutions, new Map(sources), maximumBytes) ?? archive;
}

function stripStartupModules(startup: WorkerStartupModules): WorkerStartupModules {
    const sdkBytes = startup.sdk?.bytes.byteLength ?? 0;
    const runtime = stripArchive(startup, maximumStartupBytes - sdkBytes);
    const sdk = startup.sdk === null ? null : stripArchive(startup.sdk, maximumStartupBytes - runtime.bytes.byteLength);
    return { ...runtime, sdk };
}

function serveStartupTransform(port: WorkerMessagePort): void {
    port.once('message', function transformStartup(startup: WorkerStartupModules) {
        port.postMessage(stripStartupModules(startup), []);
    });
}

if (parentPort !== null && process.argv[1] === fileURLToPath(import.meta.url)) {
    serveStartupTransform(parentPort);
}

async function transformInWorker(startup: WorkerStartupModules): Promise<WorkerStartupModules> {
    const worker = new Worker(new URL(import.meta.url), {
        execArgv: [ ...process.execArgv, '--disable-warning=ExperimentalWarning' ]
    });
    const result = new Promise<WorkerStartupModules>(function waitForStartup(resolve) {
        function useOriginalStartup(): void {
            resolve(startup);
        }
        worker.once('message', resolve);
        worker.once('messageerror', useOriginalStartup);
        worker.once('error', useOriginalStartup);
        worker.once('exit', useOriginalStartup);
    });
    try {
        worker.postMessage(startup, []);
    } catch {
        await worker.terminate();
        return startup;
    }
    return await result;
}

export async function prepareSharedWorkerStartup(startup: WorkerStartupModules): Promise<WorkerStartupModules> {
    if (!hasFrameworkTypeScript(startup) && (startup.sdk === null || !hasFrameworkTypeScript(startup.sdk))) {
        return startup;
    }
    try {
        return await transformInWorker(startup);
    } catch {
        return startup;
    }
}
