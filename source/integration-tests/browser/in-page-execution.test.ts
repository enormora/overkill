import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { suite, table, type TestScope } from '@overkill-dev/test';
import { chromium, firefox, webkit, type BrowserType, type Page } from 'playwright-core';
import type { AuthoredFile } from './support/authored-files.ts';
import { startSourceSite, servedPath } from './support/source-site.ts';
import { pageRunsSchema, testSummariesSchema, type PageRun, type TestSummary } from './support/test-run-summary.ts';

type Cleanup = TestScope['cleanup'];
type TestSite = { readonly page: Page; readonly url: string; };
type TestSelection = { readonly file: AuthoredFile; readonly titles: readonly string[] | null; };

const engines: readonly BrowserType[] = [ chromium, firefox, webkit ];
const browserTestsPath = '/source/integration-tests/browser';
const hostRun = fileURLToPath(import.meta.resolve('./support/host-run.ts'));

function engineName(engine: BrowserType): string {
    return engine.name();
}

async function serveSources(cleanup: Cleanup): Promise<string> {
    const site = await startSourceSite();
    cleanup(site.close);
    return site.url;
}

async function openTestSite(engine: BrowserType, cleanup: Cleanup): Promise<TestSite> {
    const url = await serveSources(cleanup);
    const browser = await engine.launch({ handleSIGHUP: false, handleSIGINT: false, handleSIGTERM: false });
    cleanup(async function closeBrowser() {
        await browser.close();
    });
    return { page: await browser.newPage(), url };
}

async function runInNewDocument(site: TestSite, selection: TestSelection): Promise<readonly PageRun[]> {
    const harness = JSON.stringify(servedPath(import.meta.resolve('./support/page-harness.ts')));
    const request = [ selection.file, selection.titles ];
    await site.page.goto(site.url);
    return pageRunsSchema.parse(
        await site.page.evaluate(`import(${harness}).then(({ runTests }) => runTests(...${JSON.stringify(request)}))`)
    );
}

async function runOnHost(file: AuthoredFile, signal: AbortSignal): Promise<readonly TestSummary[]> {
    const output = Promise.withResolvers<string>();
    execFile(
        process.execPath,
        [ hostRun, file ],
        { signal },
        function finishRun(error, stdout) {
            if (error === null) {
                output.resolve(stdout);
                return;
            }
            output.reject(error);
        }
    );
    return testSummariesSchema.parse(JSON.parse(await output.promise));
}

function readSummary(run: PageRun): TestSummary {
    return run.summary;
}

const pageCases = [
    { errors: [], title: 'reports a node of the document', verdict: 'fail' },
    {
        errors: [ {
            attributed: true,
            message: 'Resource acquisition failed: ' +
                'The resource "scratch" runs in the host realm. A browser page cannot start it.',
            rootCause: 'The resource "scratch" runs in the host realm. A browser page cannot start it.'
        } ],
        title: 'asks for a resource of the host',
        verdict: 'inconclusive'
    },
    {
        errors: [ { attributed: true, message: 'Uncaught exception: test uncaught error', rootCause: null } ],
        title: 'leaves an error uncaught',
        verdict: 'crashed'
    },
    {
        errors: [ { attributed: true, message: 'Unhandled rejection: test unhandled rejection', rootCause: null } ],
        title: 'leaves a rejection unhandled',
        verdict: 'crashed'
    }
] as const;

export const testNode = suite('Tests inside a browser page', [
    table({
        title: 'have the same outcomes as on the host',
        cases: engines,
        caseTitle: engineName,
        async test(scope) {
            const file = 'portable-tests.ts';
            const [ site, expected ] = await Promise.all([
                openTestSite(scope.parameters, scope.cleanup),
                runOnHost(file, scope.signal)
            ]);
            const runs = await runInNewDocument(site, { file, titles: null });
            scope.assert.deepEqual(runs.map(readSummary), expected);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'are located in their served file',
        cases: engines,
        caseTitle: engineName,
        async test(scope) {
            const site = await openTestSite(scope.parameters, scope.cleanup);
            const [ run ] = await runInNewDocument(site, { file: 'portable-tests.ts', titles: [ 'passes' ] });
            scope.assert.equal(run?.location, `${site.url}${browserTestsPath}/fixtures/portable-tests.ts:17`);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'report what only happens in a page',
        cases: engines,
        caseTitle: engineName,
        async test(scope) {
            const site = await openTestSite(scope.parameters, scope.cleanup);
            for (const { title, ...expected } of pageCases) {
                const [ run ] = await runInNewDocument(site, { file: 'page-tests.ts', titles: [ title ] });
                scope.assert.deepEqual({ errors: run?.errors, verdict: run?.summary.verdict }, expected);
            }
            return scope.assert.collect();
        }
    })
]);
