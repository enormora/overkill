import { type TestNode, test } from '@overkill-dev/test';
import { defineCompositeAssertion } from '@overkill-dev/test/assert';

import { resolvePackagedExport } from './support/packaged-module.ts';

const startupSource = 'export const app = "checkout";';

type PageRequest = {
    readonly url: string;
    readonly scenario: string;
    readonly title: string;
};

async function fetchStartupModule(pageUrl: string, html: string): Promise<Response> {
    const reference = /<script type="module" src="(?<reference>[^"]+)"><\/script>/u.exec(html)?.groups?.reference;
    if (reference === undefined) {
        throw new Error('The installed HTML response omitted the startup module.');
    }
    return await fetch(new URL(reference, pageUrl));
}

async function fetchStatus(url: URL): Promise<number> {
    const response = await fetch(url);
    await response.text();
    return response.status;
}

const assertPage = defineCompositeAssertion({
    name: 'served page',
    async assert(check, page: PageRequest) {
        const response = await fetch(page.url);
        const html = await response.text();
        const module = await fetchStartupModule(page.url, html);
        const api = await fetch(new URL('api', page.url));
        return check.group([
            check.equal(response.status, 200),
            check.equal(response.headers.get('content-type'), 'text/html; charset=utf-8'),
            check.includes(html, `<main>${page.title}</main>`),
            check.equal(module.headers.get('content-type'), 'text/javascript'),
            check.equal(await module.text(), startupSource),
            check.deepEqual(await api.json(), { scenario: page.scenario })
        ]);
    }
});

export const testNode: TestNode = test('serves app pages from the installed HTTP package', async function (scope) {
    const { defineSimulatedHttpServer } = await import(
        await resolvePackagedExport('@overkill-dev/simulation')
    ) as typeof import('../../packages/simulation/simulation.entry-point.ts');
    const { simulationHtmlResponse, startFixedSimulatedHttpServer, startSimulatedHttpServer } = await import(
        await resolvePackagedExport('@overkill-dev/simulation/http')
    ) as typeof import('../../packages/simulation/http.entry-point.ts');
    const simulation = defineSimulatedHttpServer({
        name: 'checkout',
        scenarios: { default: { title: 'Ready' }, 'payments-500': { title: 'Unavailable' } },
        handle(request, scenario) {
            const url = new URL(request.url);
            if (url.pathname === '/') {
                return simulationHtmlResponse({
                    language: 'en',
                    headMarkup: '',
                    bodyMarkup: `<main>${scenario.descriptor.title}</main>`,
                    stylesheets: [],
                    startupModule: 'start.js'
                });
            }
            if (url.pathname === '/start.js') {
                return new Response(startupSource, { headers: { 'content-type': 'text/javascript' } });
            }
            return Response.json({ scenario: scenario.key });
        }
    });

    await using routed = await startSimulatedHttpServer({ simulation });
    await using fixed = await startFixedSimulatedHttpServer({ simulation, scenario: 'payments-500' });
    const pages = [
        { url: routed.baseUrl, scenario: 'default', title: 'Ready' },
        { url: routed.scenarioUrl('payments-500', '/'), scenario: 'payments-500', title: 'Unavailable' },
        { url: fixed.baseUrl, scenario: 'payments-500', title: 'Unavailable' }
    ];
    for (const page of pages) {
        await scope.assert(assertPage, page);
    }
    scope.assert.equal(await fetchStatus(new URL('/', routed.baseUrl)), 400);
    return scope.assert.collect();
});
