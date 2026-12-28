import type { RegisterHooksOptions } from 'node:module';
import { suite, table, test } from '@overkill-dev/test';
import {
    createWorkerStartupLoader,
    readStartupModuleSource,
    shareStartupSources,
    type StartupModuleSource,
    type WorkerStartupLoader
} from './worker-startup-modules.ts';

const moduleUrl = 'file:///worker/bootstrap.mjs';
const sdkParent = new URL('../resources/parent.ts', import.meta.url);
const sdkModule = new URL('../engine/dependency.ts', import.meta.url);
const sdkTest = new URL('../engine/example.test.ts', import.meta.url);
const conditions = [ 'import' ];
Object.freeze(conditions);
const originalBytes = new Uint8Array([ 97, 98, 99 ]);
const paddedBytes = new Uint8Array([ 0, 97, 98, 99, 0 ]);

type LoadedModule = { readonly url: string; readonly source: string; };
type ModulePort = {
    readonly startup: WorkerStartupLoader;
    readonly importModule: (
        specifier: string,
        url: string,
        parentURL: string | undefined,
        source: string
    ) => LoadedModule;
};

function createModulePort(): ModulePort {
    let active: RegisterHooksOptions | null = null;
    const startup = createWorkerStartupLoader(function register(hooks) {
        active = hooks;
        return {
            deregister() {
                active = null;
            }
        };
    });
    return {
        startup,
        importModule(specifier: string, url: string, parentURL: string | undefined, source: string) {
            if (active?.resolve === undefined || active.load === undefined) {
                return { url, source };
            }
            const importAttributes = {};
            const resolution = active.resolve(specifier, { conditions, parentURL, importAttributes }, function () {
                return { format: 'module', url };
            });
            const result = active.load(
                resolution.url,
                { conditions, format: resolution.format, importAttributes },
                function () {
                    return { format: 'module', source };
                }
            );
            const contents = result.source;
            if (typeof contents !== 'string' && !Buffer.isBuffer(contents)) {
                throw new TypeError('Expected module source text.');
            }
            return { url: resolution.url, source: contents.toString() };
        }
    };
}

export const testNode = suite('worker startup sources', [
    table({
        title: 'captures exactly the bytes Node supplies for an ES module',
        cases: [
            { title: 'text', source: 'abc' },
            { title: 'array buffer', source: originalBytes.buffer },
            { title: 'slice', source: paddedBytes.subarray(1, 4) }
        ],
        caseTitle({ title }) {
            return title;
        },
        test(scope) {
            const captured = readStartupModuleSource(moduleUrl, {
                format: 'module-typescript',
                source: scope.parameters.source
            });
            if (captured === null) {
                throw new Error('Expected captured startup source.');
            }
            scope.assert.deepEqual(
                [ captured.format, Buffer.from(captured.bytes).toString() ],
                [ 'module-typescript', 'abc' ]
            );
            return scope.assert.collect();
        }
    }),
    test('leaves built-ins, CommonJS, and missing source to the ordinary loader', function (scope) {
        scope.assert.deepEqual(
            [
                readStartupModuleSource('node:path', { format: 'module', source: '' }),
                readStartupModuleSource(moduleUrl, { format: 'commonjs', source: 'module.exports = 1;' }),
                readStartupModuleSource(moduleUrl, { format: 'module' })
            ],
            [ null, null, null ]
        );
        return scope.assert.collect();
    }),
    test('fits identical modules in one region while retaining their separate formats', function (scope) {
        const source = new Map<string, StartupModuleSource>([
            [ 'first', { format: 'module', bytes: new Uint8Array([ 1, 2 ]) } ],
            [ 'second', { format: 'module-typescript', bytes: new Uint8Array([ 1, 2 ]) } ],
            [ 'different', { format: 'module', bytes: new Uint8Array([ 3, 4 ]) } ]
        ]);
        const resolutions = new Map([ [ './bootstrap.mjs', { url: moduleUrl } ] ]);
        const archive = shareStartupSources(resolutions, source, 4);
        if (archive === null) {
            throw new Error('Expected deduplicated sources to fit the budget.');
        }
        scope.assert.deepEqual(Array.from(new Uint8Array(archive.bytes)), [ 1, 2, 3, 4 ]);
        scope.assert.deepEqual(Array.from(archive.sources), [
            [ 'first', { format: 'module', offset: 0, length: 2 } ],
            [ 'second', { format: 'module-typescript', offset: 0, length: 2 } ],
            [ 'different', { format: 'module', offset: 2, length: 2 } ]
        ]);
        scope.assert.deepEqual<unknown, unknown>(
            [
                archive.resolutions.get('./bootstrap.mjs')?.url,
                shareStartupSources(resolutions, source, 3),
                shareStartupSources(resolutions, new Map(), 4)
            ],
            [ moduleUrl, null, null ]
        );
        return scope.assert.collect();
    }),
    test('replays a recorded resolution and source and releases the loader on error', async function (scope) {
        const { startup, importModule } = createModulePort();
        const capture = await startup.collectStartupModules(async function readOriginal() {
            return importModule('./main.mjs', moduleUrl, undefined, 'original');
        });
        if (capture.startup === null) {
            throw new Error('Expected to record a startup module.');
        }
        const recorded = capture.startup;
        const replacement = 'file:///worker/replaced.mjs';
        await scope.assert.rejects(async function failDuringReplay() {
            await startup.loadStartupModules(recorded, async function replay() {
                scope.assert.deepEqual(importModule('./main.mjs', replacement, undefined, 'changed'), capture.loaded);
                scope.assert.equal(importModule('./other.mjs', replacement, undefined, 'changed').source, 'changed');
                throw new Error('Replay interrupted.');
            });
        }, { message: 'Replay interrupted.' });
        scope.assert.deepEqual(importModule('./main.mjs', replacement, undefined, 'changed'), {
            url: replacement,
            source: 'changed'
        });
        return scope.assert.collect();
    }),
    table({
        title: 'restores the modules every authored test needs',
        cases: [ 'authoring', 'engine', 'platform', 'test-backbone' ],
        caseTitle(folder) {
            return folder;
        },
        async test(scope) {
            const { startup, importModule } = createModulePort();
            const module = new URL(`../${scope.parameters}/dependency.ts`, import.meta.url);
            const capture = await startup.collectStartupModules(async function loadRuntime() {
                return importModule('./main.mjs', moduleUrl, undefined, 'runtime');
            });
            if (capture.startup === null) {
                throw new Error('Expected to record runtime modules.');
            }
            const collected = await startup.collectSdkStartupModules(capture.startup, async function loadSdk() {
                return importModule('./dependency.ts', module.href, sdkParent.href, 'collected');
            });
            const restored = await startup.withSdkStartupModules(collected.startup, async function useSdk() {
                return await startup.loadSdkStartupModules(async function loadChangedModule() {
                    return importModule('./dependency.ts', module.href, sdkParent.href, 'changed');
                });
            });
            scope.assert.equal(restored.source, 'collected');
            return scope.assert.collect();
        }
    }),
    test('restores SDK dependencies while leaving test and consumer modules live', async function (scope) {
        const { startup, importModule } = createModulePort();
        const capture = await startup.collectStartupModules(async function loadRuntime() {
            return importModule('./main.mjs', moduleUrl, undefined, 'runtime');
        });
        if (capture.startup === null) {
            throw new Error('Expected to record runtime modules.');
        }
        const original = capture.startup;
        const collected = await startup.collectSdkStartupModules(original, async function loadSdk() {
            importModule('./dependency.ts', sdkModule.href, sdkParent.href, 'sdk');
            importModule('./example.test.ts', sdkTest.href, sdkParent.href, 'test');
            return importModule('./consumer.mjs', 'file:///consumer/main.mjs', undefined, 'consumer');
        });
        const load = async function loadCurrentModules(): Promise<readonly string[]> {
            return [
                importModule('./dependency.ts', sdkModule.href, sdkParent.href, 'changed SDK').source,
                importModule('./example.test.ts', sdkTest.href, sdkParent.href, 'changed test').source,
                importModule('./consumer.mjs', 'file:///consumer/main.mjs', undefined, 'changed consumer').source
            ];
        };
        scope.assert.deepEqual(
            await startup.withSdkStartupModules(collected.startup, async function useSdk() {
                return await startup.loadSdkStartupModules(load);
            }),
            [ 'sdk', 'changed test', 'changed consumer' ]
        );
        scope.assert.deepEqual(
            await startup.withSdkStartupModules(original, async function useRuntimeOnly() {
                return await startup.loadSdkStartupModules(load);
            }),
            [ 'changed SDK', 'changed test', 'changed consumer' ]
        );
        return scope.assert.collect();
    })
]);
