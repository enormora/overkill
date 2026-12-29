import { AsyncLocalStorage } from 'node:async_hooks';
import {
    // eslint-disable-next-line node/no-unsupported-features/node-builtins -- Synchronous hooks are supported on the pinned Node version.
    registerHooks,
    type LoadFnOutput,
    type LoadHookContext,
    type RegisterHooksOptions,
    type ResolveFnOutput,
    type ResolveHookContext
} from 'node:module';

export const installWorkerModuleHooks: typeof registerHooks = registerHooks;

type SourceFormat = 'module' | 'module-typescript';
type SourceRegion = { readonly format: SourceFormat; readonly offset: number; readonly length: number; };
export type StartupModuleArchive = {
    readonly bytes: SharedArrayBuffer;
    readonly sources: ReadonlyMap<string, SourceRegion>;
    readonly resolutions: ReadonlyMap<string, ResolveFnOutput>;
};
export type WorkerStartupModules = StartupModuleArchive & {
    readonly sdk: StartupModuleArchive | null;
};

export type StartupModuleSource = { readonly format: SourceFormat; readonly bytes: Uint8Array; };
type SourceChunk = { readonly bytes: Uint8Array; readonly offset: number; };
type SourceChunks = {
    readonly byteCount: number;
    readonly entries: readonly SourceChunk[];
    readonly share: (bytes: Uint8Array) => SourceChunk;
};
type SourceLayout = {
    readonly byteCount: number;
    readonly chunks: readonly SourceChunk[];
    readonly sources: ReadonlyMap<string, SourceRegion>;
};
export const maximumStartupBytes = 4_194_304;
const sdkRoots = [
    'assert',
    'authoring',
    'doubles',
    'engine',
    'platform',
    'resources',
    'simulation',
    'test-backbone',
    'transcript',
    'packages/assert',
    'packages/doubles',
    'packages/engine',
    'packages/resources',
    'packages/simulation',
    'packages/test'
]
    .map(function sdkRoot(directory) {
        const url = new URL(`../${directory}/`, import.meta.url);
        return url.href;
    });
const sdkEntryFiles = new Set([
    'html-encoding.ts',
    'implementation-preparation.ts',
    'package-version.ts',
    'packages/run/resource-lifecycle.entry-point.ts',
    'packages/run/transcript-recording.entry-point.ts',
    'packages/run/transcript-store.entry-point.ts'
]
    .map(function sdkEntry(path) {
        const url = new URL(`../${path}`, import.meta.url);
        return url.href;
    }));
const copySource = Buffer.from.bind(Buffer);
const SourceBytes = Uint8Array;

const conditionKeys = new WeakMap<readonly string[], string>();

function conditionKey(conditions: readonly string[]): string {
    const known = conditionKeys.get(conditions);
    if (known !== undefined) {
        return known;
    }
    const key = JSON.stringify(conditions);
    if (Object.isFrozen(conditions)) {
        conditionKeys.set(conditions, key);
    }
    return key;
}

function encodePart(value: string | undefined): string {
    return value === undefined ? '-' : `${value.length}:${value}`;
}

type StartupModuleContext = {
    readonly conditions: readonly string[];
    readonly importAttributes: LoadHookContext['importAttributes'] | undefined;
};

function moduleKey(
    first: string | undefined,
    second: string | undefined,
    context: StartupModuleContext
): string {
    const { conditions, importAttributes } = context;
    const conditionsKey = conditionKey(conditions);
    const attributes = importAttributes === undefined || Object.keys(importAttributes).length === 0
        ? ''
        : JSON.stringify(importAttributes);
    return encodePart(first) + encodePart(second) + encodePart(conditionsKey) + attributes;
}

function resolutionKey(specifier: string, context: ResolveHookContext): string {
    return moduleKey(context.parentURL, specifier, context);
}

function sourceKey(url: string, context: LoadHookContext): string {
    return moduleKey(url, context.format ?? undefined, context);
}

function isModuleSource(format: unknown): format is SourceFormat {
    return format === 'module' || format === 'module-typescript';
}

export function readStartupModuleSource(url: string, loaded: LoadFnOutput): StartupModuleSource | null {
    const { format, source } = loaded;
    const doesNotPassesStartsWithOrIsNotModuleSource = !url.startsWith('file:') || !isModuleSource(format);
    if (doesNotPassesStartsWithOrIsNotModuleSource || source === undefined) {
        return null;
    }
    if (typeof source === 'string') {
        return { format, bytes: Buffer.from(source) };
    }
    const bytes = ArrayBuffer.isView(source)
        ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
        : new Uint8Array(source);
    return { format, bytes };
}

function createSourceChunks(): SourceChunks {
    const byLength = new Map<number, SourceChunk[]>();
    const entries: SourceChunk[] = [];
    let byteCount = 0;
    function share(bytes: Uint8Array): SourceChunk {
        const sameLength = byLength.get(bytes.length) ?? [];
        const existing = sameLength.find(function matchesSource(chunk) {
            return Buffer.compare(chunk.bytes, bytes) === 0;
        });
        if (existing !== undefined) {
            return existing;
        }
        const chunk = { bytes, offset: byteCount };
        byteCount += bytes.length;
        entries.push(chunk);
        sameLength.push(chunk);
        byLength.set(bytes.length, sameLength);
        return chunk;
    }
    return {
        get byteCount() {
            return byteCount;
        },
        entries,
        share
    };
}

function layoutSources(modules: ReadonlyMap<string, StartupModuleSource>, maximumBytes: number): SourceLayout | null {
    const sources = new Map<string, SourceRegion>();
    const chunks = createSourceChunks();
    for (const [ key, { format, bytes } ] of modules) {
        const { offset } = chunks.share(bytes);
        if (chunks.byteCount > maximumBytes) {
            return null;
        }
        sources.set(key, { format, offset, length: bytes.length });
    }
    return { byteCount: chunks.byteCount, chunks: chunks.entries, sources };
}

export function shareStartupSources(
    resolutions: ReadonlyMap<string, ResolveFnOutput>,
    modules: ReadonlyMap<string, StartupModuleSource>,
    maximumBytes: number
): StartupModuleArchive | null {
    const layout = layoutSources(modules, maximumBytes);
    if (layout === null || layout.byteCount === 0) {
        return null;
    }
    const bytes = new SharedArrayBuffer(layout.byteCount);
    const data = new Uint8Array(bytes);
    for (const chunk of layout.chunks) {
        data.set(chunk.bytes, chunk.offset);
    }
    return { bytes, resolutions, sources: layout.sources };
}

type StartupHookRegistration = { readonly deregister: () => void; };
type RegisterStartupHooks = (hooks: RegisterHooksOptions) => StartupHookRegistration;

async function withStartupHooks<Result>(
    register: RegisterStartupHooks,
    hooks: RegisterHooksOptions,
    load: () => Promise<Result>
): Promise<Result> {
    const registration = register(hooks);
    try {
        return await load();
    } finally {
        registration.deregister();
    }
}

function isSdkModule(url: string | undefined): boolean {
    return url !== undefined && !/\.(?:test|type-test)\.[cm]?[jt]s(?:[?#]|$)/u.test(url) &&
        (sdkEntryFiles.has(url) || sdkRoots.some(function isInsideSdk(root) {
            return url.startsWith(root);
        }));
}

function isCacheableModule(url: string, parent: string | undefined, scope: 'runtime' | 'sdk'): boolean {
    return scope === 'runtime' || isSdkModule(parent) && isSdkModule(url);
}

async function recordStartupSources<Result>(
    register: RegisterStartupHooks,
    load: () => Promise<Result>,
    scope: 'runtime' | 'sdk',
    maximumBytes: number
): Promise<{
    readonly loaded: Result;
    readonly archive: StartupModuleArchive | null;
}> {
    const resolutions = new Map<string, ResolveFnOutput>();
    const sources = new Map<string, StartupModuleSource>();
    const loaded = await withStartupHooks(register, {
        resolve(specifier, context, next) {
            const result = next(specifier, context);
            if (
                result.url.startsWith('file:') && isModuleSource(result.format) &&
                isCacheableModule(result.url, context.parentURL, scope)
            ) {
                resolutions.set(resolutionKey(specifier, context), result);
            }
            return result;
        },
        load(url, context, next) {
            const result = next(url, context);
            if (scope === 'sdk' && !isSdkModule(url)) {
                return result;
            }
            const source = readStartupModuleSource(url, result);
            if (source !== null) {
                sources.set(sourceKey(url, context), source);
            }
            return result;
        }
    }, load);
    return { loaded, archive: shareStartupSources(resolutions, sources, maximumBytes) };
}

function startupBytes(archive: StartupModuleArchive, match: SourceRegion, scope: 'runtime' | 'sdk'): Buffer {
    const { bytes } = archive;
    const { offset, length } = match;
    return scope === 'sdk'
        ? copySource(new SourceBytes(bytes, offset, length))
        : Buffer.from(bytes, offset, length);
}

async function loadRecordedModules<Result>(
    register: RegisterStartupHooks,
    archive: StartupModuleArchive,
    load: () => Promise<Result>,
    scope: 'runtime' | 'sdk'
): Promise<Result> {
    return await withStartupHooks(register, {
        resolve(specifier, context, next) {
            const match = archive.resolutions.get(resolutionKey(specifier, context));
            return match === undefined ? next(specifier, context) : { ...match, shortCircuit: true };
        },
        load(url, context, next) {
            const match = archive.sources.get(sourceKey(url, context));
            return match === undefined ? next(url, context) : {
                format: match.format,
                source: startupBytes(archive, match, scope),
                shortCircuit: true
            };
        }
    }, load);
}

export type WorkerStartupLoader = {
    readonly collectStartupModules: <Result>(load: () => Promise<Result>) => Promise<{
        readonly loaded: Result;
        readonly startup: WorkerStartupModules | null;
    }>;
    readonly collectSdkStartupModules: <Result>(startup: WorkerStartupModules, load: () => Promise<Result>) => Promise<{
        readonly loaded: Result;
        readonly startup: WorkerStartupModules;
    }>;
    readonly loadStartupModules: <Result>(
        startup: WorkerStartupModules,
        load: () => Promise<Result>
    ) => Promise<Result>;
    readonly withSdkStartupModules: <Result>(
        startup: WorkerStartupModules,
        run: () => Promise<Result>
    ) => Promise<Result>;
    readonly loadSdkStartupModules: <Result>(load: () => Promise<Result>) => Promise<Result>;
};

export function createWorkerStartupLoader(register: RegisterStartupHooks): WorkerStartupLoader {
    const sdkArchives = new AsyncLocalStorage<StartupModuleArchive>();
    return {
        async collectStartupModules<Result>(load: () => Promise<Result>): Promise<{
            readonly loaded: Result;
            readonly startup: WorkerStartupModules | null;
        }> {
            const { loaded, archive } = await recordStartupSources(register, load, 'runtime', maximumStartupBytes);
            return { loaded, startup: archive === null ? null : { ...archive, sdk: null } };
        },
        async collectSdkStartupModules<Result>(
            startup: WorkerStartupModules,
            load: () => Promise<Result>
        ): Promise<{ readonly loaded: Result; readonly startup: WorkerStartupModules; }> {
            const availableBytes = maximumStartupBytes - startup.bytes.byteLength;
            const { loaded, archive } = await recordStartupSources(register, load, 'sdk', availableBytes);
            return { loaded, startup: { ...startup, sdk: archive } };
        },
        async loadStartupModules<Result>(startup: WorkerStartupModules, load: () => Promise<Result>): Promise<Result> {
            return await loadRecordedModules(register, startup, load, 'runtime');
        },
        async withSdkStartupModules<Result>(
            startup: WorkerStartupModules,
            run: () => Promise<Result>
        ): Promise<Result> {
            return await (startup.sdk === null ? run() : sdkArchives.run(startup.sdk, run));
        },
        async loadSdkStartupModules<Result>(load: () => Promise<Result>): Promise<Result> {
            const archive = sdkArchives.getStore();
            return await (archive === undefined ? load() : loadRecordedModules(register, archive, load, 'sdk'));
        }
    };
}

export const {
    collectStartupModules,
    collectSdkStartupModules,
    loadStartupModules,
    withSdkStartupModules,
    loadSdkStartupModules
} = createWorkerStartupLoader(registerHooks);
