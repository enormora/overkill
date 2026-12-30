import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import type { Browser, BrowserContext } from 'playwright-core';
import type { RuntimeAttachments } from '../../../packages/resources/resources.entry-point.ts';
import { definePlaywrightRuntime } from '../../../packages/browser/browser.entry-point.ts';
import { defineMacro, suite, test } from '../../../packages/test/test.entry-point.ts';
import {
    composeRuntimes,
    createLocalHttpServiceResource,
    defineRuntime,
    defineRuntimeMatrix,
    withRuntime
} from '../../../packages/test/resources.entry-point.ts';

const engineInput = {
    name: 'browser',
    dimensions: {},
    launch: {},
    context: {},
    appGuards: 'off'
} as const;

const browser = defineRuntimeMatrix({
    name: 'browser',
    variants: {
        chromium: definePlaywrightRuntime({ ...engineInput, engine: 'chromium' }),
        firefox: definePlaywrightRuntime({ ...engineInput, engine: 'firefox' }),
        webkit: definePlaywrightRuntime({ ...engineInput, engine: 'webkit' })
    }
});

const site = createLocalHttpServiceResource({
    name: 'site',
    scope: 'per-case',
    requirements: [],
    dependencies: {},
    address: { kind: 'loopback', port: 0 },
    createServer() {
        return createServer(function respond(_request, response) {
            response.setHeader('content-type', 'text/html');
            response.end('<h1>Served locally</h1>');
        });
    },
    handle(service) {
        return { baseUrl: service.baseUrl };
    },
    dispose() {
        return undefined;
    }
});
const app = defineRuntime({ name: 'app', dimensions: {}, requirements: [], resources: { site } });
const browsedApp = composeRuntimes(app, browser);
const cookieAttempts = new Map<string, number>();

function readBrowser(context: BrowserContext): Browser {
    const browserProcess = context.browser();
    if (browserProcess === null) {
        throw new TypeError('The context has no browser.');
    }
    return browserProcess;
}

type ProcessIdentity = { readonly processId: string; readonly parentId: string; };

function parseProcess(line: string): ProcessIdentity {
    const [ processId = '', parentId = '' ] = line.trim().split(/\s+/u, 2);
    return { processId, parentId };
}

async function listChildProcesses(): Promise<readonly string[]> {
    return await new Promise(function readProcessTable(resolve, reject) {
        const listing = execFile(
            '/bin/ps',
            [ '-Ao', 'pid=,ppid=' ],
            { timeout: 5000 },
            function tableRead(error, table) {
                if (error !== null) {
                    reject(new Error('The process table could not be read.', { cause: error }));
                    return;
                }
                const processes = table.trim().split('\n').map(parseProcess);
                const children = processes.filter(function isOtherChild({ processId, parentId }) {
                    return parentId === String(process.pid) && processId !== String(listing.pid);
                });
                resolve(children.map(function readProcessId({ processId }) {
                    return processId;
                }));
            }
        );
    });
}

async function recordBrowserProcesses(attachments: RuntimeAttachments): Promise<void> {
    const processes = await listChildProcesses();
    const evidence = await attachments.open({ kind: 'text', mediaType: 'text/plain', name: 'browser-processes' });
    await evidence.write(processes.join('\n'));
    await evidence.close();
}

const defineSharedProcessCase = defineMacro(function (title: string) {
    return test(
        title,
        withRuntime(browser, async function (scope) {
            await recordBrowserProcesses(scope.attachments);
            const browserProcess = scope.runtimes.browser.context.browser();
            scope.assert.equal(browserProcess?.isConnected(), true);
            return scope.assert.collect();
        })
    );
});

async function recordBrowserVersion(context: BrowserContext, attachments: RuntimeAttachments): Promise<void> {
    const evidence = await attachments.open({ kind: 'text', mediaType: 'text/plain', name: 'browser-version' });
    await evidence.write(readBrowser(context).version());
    await evidence.close();
}

function blockWorkerForever(): void {
    const neverNotified = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
    Atomics.wait(neverNotified, 0, 0);
}

export const testNode = suite('browser session', [
    test(
        'reads content from a local service',
        withRuntime(browsedApp, async function (scope) {
            const { page } = scope.runtimes.browser;
            await page.goto(scope.runtimes.app.site.baseUrl);
            const heading = await page.getByRole('heading').textContent();
            scope.assert.equal(heading, 'Served locally');
            return scope.assert.collect();
        })
    ),
    defineSharedProcessCase('first case in the shared browser process'),
    defineSharedProcessCase('second case in the shared browser process'),
    test(
        'retries without the cookies of the failed attempt',
        withRuntime(browser, async function (scope) {
            const { context } = scope.runtimes.browser;
            const engine = readBrowser(context).browserType().name();
            const attempt = (cookieAttempts.get(engine) ?? 0) + 1;
            cookieAttempts.set(engine, attempt);
            const cookies = await context.cookies();
            await context.addCookies([ { name: 'session', value: 'first', url: 'http://localhost' } ]);
            scope.assert.deepEqual({ attempt, cookies }, { attempt: 2, cookies: [] });
            return scope.assert.collect();
        })
    ),
    test(
        'attaches the version of the running browser',
        withRuntime(browser, async function (scope) {
            const { context } = scope.runtimes.browser;
            await recordBrowserVersion(context, scope.attachments);
            scope.assert.equal(context.browser()?.isConnected(), true);
            return scope.assert.collect();
        })
    ),
    test(
        'blocks until the runner terminates the worker',
        withRuntime(browser, async function (scope) {
            await recordBrowserProcesses(scope.attachments);
            blockWorkerForever();
            return scope.assert.collect();
        })
    )
]);
