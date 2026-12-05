import { access, copyFile, mkdir, mkdtempDisposable, realpath, unlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { suite, test } from '@overkill-dev/test';
import {
    createWorkerCompileCache,
    currentWorkerCompileCache,
    withWorkerCompileCache
} from '../../../run/worker-compile-cache.ts';
import {
    type collectSdkStartupModules,
    collectStartupModules,
    loadStartupModules,
    shareStartupSources,
    type StartupModuleArchive,
    type WorkerStartupModules
} from '../../../run/worker-startup-modules.ts';
import { prepareSharedWorkerStartup } from '../../../run/worker-startup-transform.ts';

const startupLoader = new URL('../../../run/worker-startup-modules.ts', import.meta.url);
const compileCacheModule = new URL('../../../run/worker-compile-cache.ts', import.meta.url);
type ReplayStartup = {
    readonly startup: WorkerStartupModules;
    readonly entry: string;
    readonly loader: string;
    readonly scope: 'runtime' | 'sdk';
};

async function readWorkerEvidence(worker: Worker): Promise<unknown> {
    return await new Promise(function waitForWorkerEvidence(resolve, reject) {
        worker.once('message', resolve);
        worker.once('error', reject);
        worker.once('exit', function rejectMissingEvidence(code) {
            reject(new Error(`Worker exited before reporting evidence (${code}).`));
        });
    });
}

async function replayStartupInNewWorker(input: ReplayStartup): Promise<unknown> {
    const script = `
const { parentPort, workerData } = require('node:worker_threads');
async function replay() {
    const { loadStartupModules, loadSdkStartupModules, withSdkStartupModules } = await import(workerData.loader);
    const load = () => import(workerData.entry);
    const recorded = workerData.scope === 'sdk'
        ? await withSdkStartupModules(workerData.startup, () => loadSdkStartupModules(load))
        : await loadStartupModules(workerData.startup, load);
    parentPort.postMessage(recorded.default);
}

replay().catch(error => { throw error; });
`;
    const worker = new Worker(script, { eval: true, workerData: input });
    return await readWorkerEvidence(worker);
}

async function observeStartupSharing(nodeOptions: string): Promise<unknown> {
    const script = `
const { parentPort, workerData } = require('node:worker_threads');
import(workerData).then(({ canShareStartupModules }) => {
    parentPort.postMessage(canShareStartupModules());
}).catch(error => { throw error; });
`;
    const worker = new Worker(script, {
        eval: true,
        execArgv: [],
        env: { NODE_OPTIONS: nodeOptions },
        workerData: compileCacheModule.href
    });
    return await readWorkerEvidence(worker);
}

async function writeSdkStartupFixture(directory: string): Promise<{
    readonly entry: string;
    readonly example: string;
    readonly loader: string;
    readonly runtime: string;
    readonly sdkDependency: string;
}> {
    const loader = join(directory, 'run', 'archive.ts');
    const sdkDependency = join(directory, 'engine', 'implementation.mjs');
    const runtime = join(directory, 'runtime.mjs');
    const entry = join(directory, 'test-entry.mjs');
    await Promise.all([
        mkdir(join(directory, 'run')),
        mkdir(join(directory, 'resources')),
        mkdir(join(directory, 'engine'))
    ]);
    await Promise.all([
        copyFile(startupLoader, loader),
        writeFile(sdkDependency, 'export default 42;'),
        writeFile(join(directory, 'resources', 'index.mjs'), "export { default } from '../engine/implementation.mjs';"),
        writeFile(runtime, 'export default true;'),
        writeFile(entry, "import sdk from './resources/index.mjs'; export default [sdk, 'original'];")
    ]);
    return {
        entry: pathToFileURL(entry).href,
        example: entry,
        loader: pathToFileURL(loader).href,
        runtime: pathToFileURL(runtime).href,
        sdkDependency
    };
}

async function captureSdkFixture(
    fixture: Readonly<Awaited<ReturnType<typeof writeSdkStartupFixture>>>
): Promise<WorkerStartupModules> {
    const loader = await import(fixture.loader) as {
        readonly collectStartupModules: typeof collectStartupModules;
        readonly collectSdkStartupModules: typeof collectSdkStartupModules;
    };
    const { startup } = await loader.collectStartupModules(async function readRuntime() {
        return await import(fixture.runtime) as unknown;
    });
    if (startup === null) {
        throw new Error('Expected captured worker startup modules.');
    }
    const recorded = await loader.collectSdkStartupModules(startup, async function collectUserModule() {
        return await import(fixture.entry) as unknown;
    });
    return recorded.startup;
}

async function writeDuplicateStartupSources(directory: string): Promise<{
    readonly entry: string;
    readonly sources: readonly string[];
    readonly expected: readonly string[];
}> {
    const files = {
        first: join(directory, 'first.mjs'),
        second: join(directory, 'second.mjs'),
        left: join(directory, 'left.mjs'),
        right: join(directory, 'right.mjs'),
        entry: join(directory, 'entry.mjs')
    };
    const source = `export default import.meta.url;\n//${'x'.repeat(2_200_000)}\n`;
    const entrySource = `
import first from './first.mjs';
import second from './second.mjs';
import left from './left.mjs';
import right from './right.mjs';
export default [first, second, left, right];
`;
    await Promise.all([
        writeFile(files.first, source),
        writeFile(files.second, source),
        writeFile(files.left, "export default 'left';"),
        writeFile(files.right, "export default 'next';"),
        writeFile(files.entry, entrySource)
    ]);
    const [ firstPath, secondPath ] = await Promise.all([ realpath(files.first), realpath(files.second) ]);
    return {
        entry: pathToFileURL(files.entry).href,
        sources: [ files.first, files.second, files.left, files.right ],
        expected: [ pathToFileURL(firstPath).href, pathToFileURL(secondPath).href, 'left', 'next' ]
    };
}

const typedStartupSource = 'export const value: number = 42;';

function makeSharedStartupFixture(): WorkerStartupModules {
    const empty = new URL('../../../run/empty.ts', import.meta.url);
    const sdk = new URL('../../../run/sdk.ts', import.meta.url);
    const aliased = new URL('../../../run/sdk.ts?second', import.meta.url);
    const external = 'file:///consumer/test.ts';
    const entries = Array.from([ empty.href, sdk.href, aliased.href, external ], function record(url) {
        return [ `${url.length}:${url}`, {
            format: 'module-typescript',
            bytes: Buffer.from(url === empty.href ? '' : typedStartupSource)
        } ] as const;
    });
    const startup = shareStartupSources(new Map(), new Map(entries), 1024);
    if (startup === null) {
        throw new Error('Expected captured startup modules.');
    }
    return { ...startup, sdk: startup };
}

function readStartupFixture(archive: StartupModuleArchive | null): readonly (readonly string[])[] {
    if (archive === null) {
        throw new Error('Expected captured SDK modules.');
    }
    return Array.from(archive.sources.values(), function describe(module) {
        const bytes = Buffer.from(archive.bytes, module.offset, module.length);
        return [ module.format, bytes.toString('utf8') ];
    });
}

export const testNode = suite('fresh worker compile cache', [
    test('shares startup modules with inherited audit options and excludes user preloads', async function (scope) {
        const inheritedOptions = '--permission-audit --allow-inspector';
        scope.assert.deepEqual(
            await Promise.all([
                observeStartupSharing(inheritedOptions),
                observeStartupSharing(`${inheritedOptions} --import=./preload.mjs`)
            ]),
            [ true, false ]
        );
        return scope.assert.collect();
    }),
    test('claims one writer across lanes and shares the seeded directory', async function (scope) {
        const cache = createWorkerCompileCache('collect');
        const [ seed, competing ] = await Promise.all([ cache.claim('collect'), cache.claim('run') ]);
        scope.assert.equal(seed?.mode, 'seed');
        scope.assert.null(competing);
        await cache.dispose();
        return scope.assert.collect();
    }),
    test('shares captured startup while the first execution worker seeds its cache', async function (scope) {
        const cache = createWorkerCompileCache('collect');
        const seed = await cache.claim('collect');
        const startup = {
            bytes: new SharedArrayBuffer(1),
            sources: new Map(),
            resolutions: new Map(),
            sdk: null
        };
        cache.seedCompleted(startup);
        const [ execution, reader ] = await Promise.all([ cache.claim('run'), cache.claim('run') ]);
        scope.assert.partialDeepEqual<unknown, unknown>(
            [ execution, reader ],
            [ { directory: seed?.directory, mode: 'seed' }, { directory: seed?.directory, mode: 'read-only' } ]
        );
        scope.assert.true(execution?.startup === startup);
        scope.assert.true(reader?.startup === startup);
        await cache.dispose();
        return scope.assert.collect();
    }),
    test('seeds execution when collection did not capture startup modules', async function (scope) {
        const cache = createWorkerCompileCache('collect');
        const seed = await cache.claim('collect');
        cache.seedCompleted(null);
        const execution = await cache.claim('run');
        cache.seedCompleted(null);
        const reader = await cache.claim('run');
        scope.assert.partialDeepEqual<unknown, unknown>(
            [ execution, reader ],
            [ { directory: seed?.directory, mode: 'seed' }, { directory: seed?.directory, mode: 'read-only' } ]
        );
        await cache.dispose();
        return scope.assert.collect();
    }),
    test('replays startup while loading a CommonJS dependency', async function (scope) {
        await using directory = await mkdtempDisposable(join(tmpdir(), 'overkill-worker-startup-'));
        const startupPath = join(directory.path, 'startup.mjs');
        const dependencyPath = join(directory.path, 'dependency.cjs');
        const { startup } = await collectStartupModules(async function loadStartup() {
            await writeFile(startupPath, 'export const startup = true;');
            return await import(pathToFileURL(startupPath).href) as unknown;
        });
        if (startup === null) {
            throw new Error('Expected captured worker startup modules.');
        }
        const result = await loadStartupModules(startup, async function loadDependency() {
            await writeFile(dependencyPath, 'module.exports = 42;');
            return createRequire(import.meta.url)(dependencyPath) as unknown;
        });
        scope.assert.equal(result, 42);
        return scope.assert.collect();
    }),
    test('shares storage for identical module sources while preserving each module URL', async function (scope) {
        await using directory = await mkdtempDisposable(join(tmpdir(), 'overkill-worker-startup-'));
        const fixture = await writeDuplicateStartupSources(directory.path);
        const { startup } = await collectStartupModules(async function importEntry() {
            return await import(fixture.entry) as unknown;
        });
        if (startup === null) {
            throw new Error('Expected identical sources to fit in the startup archive.');
        }
        await Promise.all(fixture.sources.map(unlink));
        scope.assert.deepEqual<unknown, unknown>(
            await replayStartupInNewWorker({
                startup,
                entry: fixture.entry,
                loader: startupLoader.href,
                scope: 'runtime'
            }),
            fixture.expected
        );
        return scope.assert.collect();
    }),
    test('replays SDK dependencies and loads the current user module', async function (scope) {
        await using directory = await mkdtempDisposable(join(tmpdir(), 'overkill-sdk-startup-'));
        const fixture = await writeSdkStartupFixture(directory.path);
        const startup = await captureSdkFixture(fixture);
        await unlink(fixture.sdkDependency);
        await writeFile(fixture.example, "import sdk from './resources/index.mjs'; export default [sdk, 'updated'];");
        const replay = await replayStartupInNewWorker({
            startup,
            entry: fixture.entry,
            loader: fixture.loader,
            scope: 'sdk'
        });
        scope.assert.deepEqual<unknown, unknown>(replay, [ 42, 'updated' ]);
        return scope.assert.collect();
    }),
    test('strips shared framework TypeScript and preserves external modules', async function (scope) {
        const stripped = await prepareSharedWorkerStartup(makeSharedStartupFixture());
        const empty = new URL('../../../run/empty.ts', import.meta.url);
        const sdk = new URL('../../../run/sdk.ts', import.meta.url);
        const aliased = new URL('../../../run/sdk.ts?second', import.meta.url);
        const expected = [
            [ 'module', `\n\n//# sourceURL=${empty.href}` ],
            [ 'module', `export const value         = 42;\n\n//# sourceURL=${sdk.href}` ],
            [ 'module', `export const value         = 42;\n\n//# sourceURL=${aliased.href}` ],
            [ 'module-typescript', typedStartupSource ]
        ];
        scope.assert.deepEqual(readStartupFixture(stripped), expected);
        scope.assert.deepEqual(readStartupFixture(stripped.sdk), expected);
        return scope.assert.collect();
    }),
    test('retries a failed seed and removes its directory on disposal', async function (scope) {
        const directory = await withWorkerCompileCache('run', async function retrySeed() {
            const cache = currentWorkerCompileCache();
            if (cache === null) {
                throw new Error('Expected an active worker cache.');
            }
            scope.assert.null(await cache.claim('collect'));
            const first = await cache.claim('run');
            cache.seedFailed();
            const retry = await cache.claim('run');
            scope.assert.equal(retry?.directory, first?.directory);
            scope.assert.equal(retry?.mode, 'seed');
            return retry?.directory;
        });
        if (directory === undefined) {
            throw new Error('Expected an acquired worker cache directory.');
        }
        await scope.assert.rejects(async function readDisposedDirectory() {
            await access(directory);
        }, { code: 'ENOENT' });
        return scope.assert.collect();
    })
]);
