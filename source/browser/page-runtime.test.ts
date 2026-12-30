import { suite, test } from '@overkill-dev/test';
import type { Page } from 'playwright-core';
import { startRuntime } from '../resources/host-resource-sessions.ts';
import { documentProvisioning, type RuntimeDefinition } from '../resources/runtime-definition.ts';
import type { TestDocument } from '../test-backbone/remote-case-body.ts';
import { createPlaywrightLibrary, type PlaywrightLibraryFixture } from '../test-support/playwright-library.ts';
import type { PageHarnessAddress } from './page-harness.ts';
import { createPageRuntimeFactory, type DefinePageRuntime } from './page-runtime.ts';

const pageInput = {
    name: 'page',
    engine: 'firefox',
    dimensions: { device: 'desktop' },
    launch: {},
    context: {}
} as const;
const address: PageHarnessAddress = { documentUrl: 'test:document', endpointModuleUrl: 'test:endpoint' };
const testDocument: TestDocument = {
    async runTest() {
        return { kind: 'completed', outcome: { kind: 'pass' }, runnerErrors: [] };
    }
};

type OpenedDocument = { readonly address: PageHarnessAddress; readonly page: Page; };
type PageFixture = {
    readonly definePageRuntime: DefinePageRuntime;
    readonly harnessEvents: readonly string[];
    readonly library: PlaywrightLibraryFixture;
    readonly openedDocuments: readonly OpenedDocument[];
};

function continueUninterrupted(): undefined {
    return undefined;
}

function createPageFixture(): PageFixture {
    const library = createPlaywrightLibrary({
        version: '1.66.0',
        whenLoaded: continueUninterrupted,
        whenLaunched: continueUninterrupted
    });
    const openedDocuments: OpenedDocument[] = [];
    const harnessEvents: string[] = [];
    return {
        harnessEvents,
        library,
        openedDocuments,
        definePageRuntime: createPageRuntimeFactory({
            loadPlaywright: library.loadPlaywright,
            async openDocument(page, harnessAddress) {
                openedDocuments.push({ address: harnessAddress, page });
                return testDocument;
            },
            async startHarness() {
                harnessEvents.push('started');
                return {
                    address,
                    async close() {
                        harnessEvents.push('closed');
                    }
                };
            }
        })
    };
}

async function provisionDocument(runtime: RuntimeDefinition): Promise<unknown> {
    const provisioning = documentProvisioning(runtime);
    if (provisioning === null) {
        throw new TypeError('The runtime provides no document.');
    }
    const { signal } = new AbortController();
    const session = await startRuntime({ runtime: provisioning, signal });
    await session.disposeOnce({ signal });
    return Reflect.get(session.context, 'document');
}

export const testNode = suite('Page runtime', [
    test('starts nothing when only defined', function (scope) {
        const { definePageRuntime, harnessEvents, library } = createPageFixture();
        definePageRuntime(pageInput);
        scope.assert.deepEqual([ ...harnessEvents, ...library.events ], []);
        return scope.assert.collect();
    }),
    test('runs test bodies in a browser document', function (scope) {
        const { bodyTarget } = createPageFixture().definePageRuntime(pageInput).id;
        scope.assert.equal(bodyTarget, 'browser-document');
        return scope.assert.collect();
    }),
    test('adds the engine to the declared dimensions', function (scope) {
        const { dimensions } = createPageFixture().definePageRuntime(pageInput);
        scope.assert.deepEqual(dimensions, { device: 'desktop', engine: 'firefox' });
        return scope.assert.collect();
    }),
    test('gives the test body no host resource', function (scope) {
        scope.assert.deepEqual(createPageFixture().definePageRuntime(pageInput).resources, {});
        return scope.assert.collect();
    }),
    test('opens the harness document in the provisioned page', async function (scope) {
        const { definePageRuntime, library, openedDocuments } = createPageFixture();
        await provisionDocument(definePageRuntime(pageInput));
        scope.assert.deepEqual(openedDocuments, [ { address, page: library.page } ]);
        return scope.assert.collect();
    }),
    test('closes the harness it started', async function (scope) {
        const { definePageRuntime, harnessEvents } = createPageFixture();
        await provisionDocument(definePageRuntime(pageInput));
        scope.assert.deepEqual(harnessEvents, [ 'started', 'closed' ]);
        return scope.assert.collect();
    }),
    test('closes the context before its browser', async function (scope) {
        const { definePageRuntime, library } = createPageFixture();
        await provisionDocument(definePageRuntime(pageInput));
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
    test('provides the opened document', async function (scope) {
        const document = await provisionDocument(createPageFixture().definePageRuntime(pageInput));
        scope.assert.equal(document, testDocument);
        return scope.assert.collect();
    }),
    test('passes the launch and context options to the engine', async function (scope) {
        const { definePageRuntime, library } = createPageFixture();
        const options = { launch: { slowMo: 5 }, context: { locale: 'en-GB' } };
        await provisionDocument(definePageRuntime({ ...pageInput, ...options }));
        const [ launch ] = library.launches;
        scope.assert.deepEqual(
            { contexts: library.contexts, engine: launch?.engine, slowMo: launch?.options?.slowMo },
            { contexts: [ options.context ], engine: 'firefox', slowMo: 5 }
        );
        return scope.assert.collect();
    })
]);
