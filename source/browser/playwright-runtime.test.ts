import { suite, table, test } from '@overkill-dev/test';
import { defineRuntimeMatrix } from '../packages/resources/resources.entry-point.ts';
import { collectComponentVersions, type ComponentVersion } from '../resource-versions.ts';
import { startRuntime } from '../resources/host-resource-sessions.ts';
import { runWithSoftDeadline } from '../test-backbone/soft-timeout.ts';
import { createPlaywrightLibrary, type PlaywrightLibraryFixture } from '../test-support/playwright-library.ts';
import type { BrowserEngine } from './browser-provisioning.ts';
import { createPlaywrightRuntimeFactory, type DefinePlaywrightRuntime } from './playwright-runtime.ts';

const browserInput = {
    name: 'browser',
    engine: 'chromium',
    dimensions: {},
    launch: {},
    context: {},
    appGuards: 'off'
} as const;

function continueUninterrupted(): undefined {
    return undefined;
}

const uninterrupted = {
    version: '1.66.0',
    whenLoaded: continueUninterrupted,
    whenLaunched: continueUninterrupted
};

function createRuntimeFactory(library: PlaywrightLibraryFixture): DefinePlaywrightRuntime {
    return createPlaywrightRuntimeFactory(library.loadPlaywright);
}

async function collectSessionVersions(
    library: PlaywrightLibraryFixture,
    engine: BrowserEngine
): Promise<readonly ComponentVersion[]> {
    const runtime = createRuntimeFactory(library)({ ...browserInput, engine });
    const { signal } = new AbortController();
    const versions: ComponentVersion[] = [];
    const session = await collectComponentVersions(function collect(components) {
        versions.push(...components);
    }, async function startSession() {
        return await startRuntime({ runtime, signal });
    });
    await session.disposeOnce({ signal });
    return versions;
}

export const testNode = suite('Playwright runtime', [
    test('does not load Playwright when only defined', function (scope) {
        const library = createPlaywrightLibrary(uninterrupted);
        createRuntimeFactory(library)(browserInput);
        scope.assert.deepEqual(library.events, []);
        return scope.assert.collect();
    }),
    table({
        title: 'launches the requested engine',
        cases: [ 'chromium', 'firefox', 'webkit' ] as const,
        caseTitle(engine) {
            return engine;
        },
        async test(scope) {
            const engine = scope.parameters;
            const library = createPlaywrightLibrary(uninterrupted);
            const runtime = createRuntimeFactory(library)({ ...browserInput, engine });
            const { signal } = new AbortController();
            const session = await startRuntime({ runtime, signal });
            await session.disposeOnce({ signal });
            scope.assert.equal(library.launches[0]?.engine, engine);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'reports the versions of Playwright and the launched engine',
        cases: [ 'chromium', 'firefox', 'webkit' ] as const,
        caseTitle(engine) {
            return engine;
        },
        async test(scope) {
            const engine = scope.parameters;
            const versions = await collectSessionVersions(createPlaywrightLibrary(uninterrupted), engine);
            scope.assert.deepEqual(versions, [
                { name: 'playwright-core', version: '1.66.0' },
                { name: engine, version: `${engine} version` }
            ]);
            return scope.assert.collect();
        }
    }),
    test('reports an unknown Playwright version as null', async function (scope) {
        const library = createPlaywrightLibrary({ ...uninterrupted, version: null });
        const [ playwright ] = await collectSessionVersions(library, 'chromium');
        scope.assert.deepEqual<unknown, unknown>(playwright, { name: 'playwright-core', version: null });
        return scope.assert.collect();
    }),
    test('adds the engine to the declared dimensions', function (scope) {
        const library = createPlaywrightLibrary(uninterrupted);
        const runtime = createRuntimeFactory(library)({ ...browserInput, dimensions: { device: 'desktop' } });
        scope.assert.deepEqual(runtime.dimensions, { device: 'desktop', engine: 'chromium' });
        return scope.assert.collect();
    }),
    test('leaves process signals to the runner while keeping launch options', async function (scope) {
        const library = createPlaywrightLibrary(uninterrupted);
        const runtime = createRuntimeFactory(library)({ ...browserInput, launch: { slowMo: 5 } });
        const { signal } = new AbortController();
        const session = await startRuntime({ runtime, signal });
        await session.disposeOnce({ signal });
        scope.assert.deepEqual(library.launches, [ {
            engine: 'chromium',
            options: { slowMo: 5, handleSIGHUP: false, handleSIGINT: false, handleSIGTERM: false }
        } ]);
        return scope.assert.collect();
    }),
    test('opens the context with the given options', async function (scope) {
        const library = createPlaywrightLibrary(uninterrupted);
        const runtime = createRuntimeFactory(library)({ ...browserInput, context: { locale: 'en-GB' } });
        const { signal } = new AbortController();
        const session = await startRuntime({ runtime, signal });
        await session.disposeOnce({ signal });
        scope.assert.deepEqual(library.contexts, [ { locale: 'en-GB' } ]);
        return scope.assert.collect();
    }),
    test('limits waits of the context with its default timeout', async function (scope) {
        const library = createPlaywrightLibrary(uninterrupted);
        const runtime = createRuntimeFactory(library)({ ...browserInput, defaultTimeout: 250 });
        const { signal } = new AbortController();
        const session = await startRuntime({ runtime, signal });
        await session.disposeOnce({ signal });
        scope.assert.deepEqual(library.defaultTimeouts, [ 250 ]);
        return scope.assert.collect();
    }),
    test('limits waits of the context by the soft timeout of its test', async function (scope) {
        const library = createPlaywrightLibrary(uninterrupted);
        const runtime = createRuntimeFactory(library)(browserInput);
        const { signal } = new AbortController();
        const session = await runWithSoftDeadline(function readRemaining() {
            return 5000;
        }, async function startWithinTest() {
            return await startRuntime({ runtime, signal });
        });
        await session.disposeOnce({ signal });
        scope.assert.deepEqual(library.defaultTimeouts, [ 4000 ]);
        return scope.assert.collect();
    }),
    test('keeps the timeouts of Playwright without a soft timeout', async function (scope) {
        const library = createPlaywrightLibrary(uninterrupted);
        const runtime = createRuntimeFactory(library)(browserInput);
        const { signal } = new AbortController();
        const session = await startRuntime({ runtime, signal });
        await session.disposeOnce({ signal });
        scope.assert.deepEqual(library.defaultTimeouts, []);
        return scope.assert.collect();
    }),
    test('rejects an invalid default timeout when defined', function (scope) {
        const defineRuntime = createRuntimeFactory(createPlaywrightLibrary(uninterrupted));
        scope.assert.throws(function () {
            defineRuntime({ ...browserInput, defaultTimeout: 0 });
        }, { message: 'defaultTimeout must be a positive whole number of milliseconds.' });
        return scope.assert.collect();
    }),
    test('runs test bodies on the host', function (scope) {
        const runtime = createRuntimeFactory(createPlaywrightLibrary(uninterrupted))(browserInput);
        scope.assert.equal(runtime.id.bodyTarget, 'host');
        return scope.assert.collect();
    }),
    test('exposes the page opened by Playwright', async function (scope) {
        const library = createPlaywrightLibrary(uninterrupted);
        const runtime = createRuntimeFactory(library)(browserInput);
        const { signal } = new AbortController();
        const session = await startRuntime({ runtime, signal });
        await session.disposeOnce({ signal });
        scope.assert.equal(session.context.page, library.page);
        return scope.assert.collect();
    }),
    test('closes the context before its browser', async function (scope) {
        const library = createPlaywrightLibrary(uninterrupted);
        const runtime = createRuntimeFactory(library)(browserInput);
        const { signal } = new AbortController();
        const session = await startRuntime({ runtime, signal });
        await session.disposeOnce({ signal });
        scope.assert.deepEqual(library.events, [
            'playwright loaded',
            'browser launched',
            'context opened',
            'page opened',
            'context closed',
            'browser closed'
        ]);
        return scope.assert.collect();
    }),
    test('closes a browser whose launch was cancelled', async function (scope) {
        const cancellation = new AbortController();
        const library = createPlaywrightLibrary({
            ...uninterrupted,
            whenLaunched() {
                cancellation.abort(new Error('Cancelled launch.'));
            }
        });
        const runtime = createRuntimeFactory(library)(browserInput);
        await Promise.allSettled([ startRuntime({ runtime, signal: cancellation.signal }) ]);
        scope.assert.deepEqual(library.events, [ 'playwright loaded', 'browser launched', 'browser closed' ]);
        return scope.assert.collect();
    }),
    test('rejects acquisition when the launch was cancelled', async function (scope) {
        const cancellation = new AbortController();
        const library = createPlaywrightLibrary({
            ...uninterrupted,
            whenLaunched() {
                cancellation.abort(new Error('Cancelled launch.'));
            }
        });
        const runtime = createRuntimeFactory(library)(browserInput);
        const [ acquisition ] = await Promise.allSettled([ startRuntime({ runtime, signal: cancellation.signal }) ]);
        scope.assert.equal(acquisition.status, 'rejected');
        return scope.assert.collect();
    }),
    test('launches no browser when cancelled while Playwright loads', async function (scope) {
        const cancellation = new AbortController();
        const library = createPlaywrightLibrary({
            ...uninterrupted,
            whenLoaded() {
                cancellation.abort(new Error('Cancelled load.'));
            }
        });
        const runtime = createRuntimeFactory(library)(browserInput);
        await Promise.allSettled([ startRuntime({ runtime, signal: cancellation.signal }) ]);
        scope.assert.deepEqual(library.launches, []);
        return scope.assert.collect();
    }),
    test('names the resources of matrix variants apart', function (scope) {
        const definePlaywrightRuntime = createRuntimeFactory(createPlaywrightLibrary(uninterrupted));
        const matrix = defineRuntimeMatrix({
            name: 'browser',
            variants: {
                desktop: definePlaywrightRuntime({ ...browserInput, dimensions: { device: 'desktop' } }),
                mobile: definePlaywrightRuntime({ ...browserInput, dimensions: { device: 'mobile' } })
            }
        });
        const { desktop, mobile } = matrix.variants;
        scope.assert.notEqual(desktop.runtime.resources.page.name, mobile.runtime.resources.page.name);
        return scope.assert.collect();
    })
]);
