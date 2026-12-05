import { suite, test } from '@overkill-dev/test';
import {
    maximumStartupBytes,
    shareStartupSources,
    type StartupModuleArchive,
    type StartupModuleSource,
    type WorkerStartupModules
} from './worker-startup-modules.ts';
import {
    prepareSharedWorkerStartup,
    prepareSharedWorkerStartupWith,
    stripStartupModulesWith
} from './worker-startup-transform.ts';

const framework = new URL('./bootstrap.ts', import.meta.url);
const unsupported = new URL('./unsupported.ts', import.meta.url);
const consumer = 'file:///consumer/test.ts';
const typed = 'export const value: number = 42;';
const stripped = 'export const value = 42;';

type ModuleDescription = { readonly format: StartupModuleSource['format']; readonly source: string; };

function sourceKey(url: string): string {
    return `${url.length}:${url}`;
}

function archive(...urls: readonly string[]): StartupModuleArchive {
    const sources = new Map<string, StartupModuleSource>();
    for (const url of urls) {
        sources.set(sourceKey(url), { format: 'module-typescript', bytes: Buffer.from(typed) });
    }
    const result = shareStartupSources(new Map(), sources, maximumStartupBytes);
    if (result === null) {
        throw new Error('Expected the module sources to fit.');
    }
    return result;
}

function describeModule(startup: StartupModuleArchive, url: string): ModuleDescription {
    const region = startup.sources.get(sourceKey(url));
    if (region === undefined) {
        throw new Error(`Missing archived source for ${url}.`);
    }
    return { format: region.format, source: Buffer.from(startup.bytes, region.offset, region.length).toString('utf8') };
}

export const testNode = suite('worker startup source transformation', [
    test(
        'transforms framework modules in both archives while preserving consumer and unsupported source',
        function (scope) {
            const startup = { ...archive(framework.href, consumer), sdk: archive(framework.href, unsupported.href) };
            const transformed = stripStartupModulesWith(startup, function strip(_source, url) {
                if (url === unsupported.href) {
                    throw new Error('Unsupported syntax.');
                }
                return stripped;
            });
            if (transformed.sdk === null) {
                throw new Error('Expected SDK startup modules.');
            }
            scope.assert.deepEqual([
                describeModule(transformed, framework.href),
                describeModule(transformed.sdk, framework.href),
                describeModule(transformed, consumer),
                describeModule(transformed.sdk, unsupported.href)
            ], [
                { format: 'module', source: stripped },
                { format: 'module', source: stripped },
                { format: 'module-typescript', source: typed },
                { format: 'module-typescript', source: typed }
            ]);
            return scope.assert.collect();
        }
    ),
    test('retains the original source when the transformed archive exceeds the shared budget', function (scope) {
        const startup = { ...archive(framework.href), sdk: null };
        const transformed = stripStartupModulesWith(startup, function expandSource() {
            return 'x'.repeat(maximumStartupBytes + 1);
        });
        scope.assert.deepEqual(describeModule(transformed, framework.href), {
            format: 'module-typescript',
            source: typed
        });
        return scope.assert.collect();
    }),
    test('skips the worker when no framework TypeScript is present', async function (scope) {
        const startup = { ...archive(consumer), sdk: archive(consumer) };
        scope.assert.equal(await prepareSharedWorkerStartup(startup), startup);
        let transforms = 0;
        await prepareSharedWorkerStartupWith(startup, async function transform() {
            transforms += 1;
            return startup;
        });
        scope.assert.equal(transforms, 0);
        return scope.assert.collect();
    }),
    test('returns a transformed SDK archive and recovers when the transform worker fails', async function (scope) {
        const startup = { ...archive(consumer), sdk: archive(framework.href) };
        const transformed = await prepareSharedWorkerStartupWith(
            startup,
            async function transform(input: WorkerStartupModules) {
                return stripStartupModulesWith(input, function strip() {
                    return stripped;
                });
            }
        );
        if (transformed.sdk === null) {
            throw new Error('Expected transformed SDK source.');
        }
        scope.assert.equal(describeModule(transformed.sdk, framework.href).source, stripped);
        const fallback = await prepareSharedWorkerStartupWith(startup, async function fail() {
            throw new Error('Worker failed.');
        });
        if (fallback.sdk === null) {
            throw new Error('Expected original SDK source.');
        }
        scope.assert.equal(describeModule(fallback.sdk, framework.href).source, typed);
        return scope.assert.collect();
    })
]);
