import type { Page } from 'playwright-core';
import { definePlaywrightRuntime } from '../../../packages/browser/browser.entry-point.ts';
import { onPage } from '../../../packages/browser/playwright.entry-point.ts';
import { suite, test } from '../../../packages/test/test.entry-point.ts';
import { defineRuntimeMatrix, withRuntime } from '../../../packages/test/resources.entry-point.ts';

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

const shortWait = { timeout: 3000 };
const softTimeoutMilliseconds = 15_000;
const updatingPage = `
    <p id="status">  Payment
        pending </p>
    <p id="notice" hidden>Notice</p>
    <p id="spinner">Loading</p>
    <p id="obsolete">Obsolete</p>
    <input id="amount" value="1">
    <a id="receipt" href="/pending">Receipt</a>
    <script>
        setTimeout(() => {
            document.querySelector('#status').innerHTML = '\\n  Payment <b>accepted</b>\\n';
            document.querySelector('#notice').hidden = false;
            document.querySelector('#spinner').hidden = true;
            document.querySelector('#obsolete').remove();
            document.querySelector('#amount').value = '25';
            document.querySelector('#receipt').setAttribute('href', '/receipt');
            document.body.append(Object.assign(document.createElement('p'), { id: 'added' }));
        }, 500);
    </script>
`;

async function openStaticPage(page: Page): Promise<void> {
    await page.setContent(`
        <p id="status">Payment pending</p>
        <input id="amount" value="1">
        <a id="receipt" href="/pending">Receipt</a>
        <p class="item">One</p>
        <p class="item">Two</p>
    `);
}

export const testNode = suite('locator checks', [
    test(
        'wait for a delayed update',
        withRuntime(browser, async function (scope) {
            const { page } = scope.runtimes.browser;
            await page.setContent(updatingPage);
            await Promise.all([
                scope.assert(onPage.hasText(), page.locator('#status'), 'Payment accepted'),
                scope.assert(onPage.hasText(), page.locator('#status'), /accepted/u),
                scope.assert(onPage.visible(), page.locator('#notice')),
                scope.assert(onPage.hidden(), page.locator('#spinner')),
                scope.assert(onPage.detached(), page.locator('#obsolete')),
                scope.assert(onPage.attached(), page.locator('#added')),
                scope.assert(onPage.hasValue(), page.locator('#amount'), '25'),
                scope.assert(onPage.hasAttribute(), page.locator('#receipt'), { name: 'href', value: '/receipt' })
            ]);
            return scope.assert.collect();
        })
    ),
    test(
        'report unmet conditions',
        withRuntime(browser, async function (scope) {
            const { page } = scope.runtimes.browser;
            await openStaticPage(page);
            await Promise.all([
                scope.assert(onPage.hasText(shortWait), page.locator('#status'), 'Payment accepted'),
                scope.assert(onPage.visible(shortWait), page.locator('#missing')),
                scope.assert(onPage.hidden(shortWait), page.locator('#status')),
                scope.assert(onPage.attached(shortWait), page.locator('#missing')),
                scope.assert(onPage.detached(shortWait), page.locator('#status')),
                scope.assert(onPage.hasValue(shortWait), page.locator('#amount'), '25'),
                scope.assert(onPage.hasAttribute(shortWait), page.locator('#receipt'), {
                    name: 'href',
                    value: '/receipt'
                })
            ]);
            return scope.assert.collect();
        })
    ),
    test(
        'report an ambiguous locator',
        withRuntime(browser, async function (scope) {
            const { page } = scope.runtimes.browser;
            await openStaticPage(page);
            await scope.assert(onPage.hasText(), page.locator('.item'), 'One');
            return scope.assert.collect();
        })
    ),
    test(
        'around the soft timeout: open the browser',
        withRuntime(browser, async function (scope) {
            const { page } = scope.runtimes.browser;
            await openStaticPage(page);
            await scope.assert(onPage.visible(), page.locator('#status'));
            return scope.assert.collect();
        })
    ),
    test({
        title: 'around the soft timeout: give up in time without an explicit limit',
        controls: { timeoutMilliseconds: softTimeoutMilliseconds },
        body: withRuntime(browser, async function (scope) {
            const { page } = scope.runtimes.browser;
            await openStaticPage(page);
            await scope.assert(onPage.visible(), page.locator('#missing'));
            return scope.assert.collect();
        })
    }),
    test({
        title: 'around the soft timeout: stop despite a longer limit',
        controls: { timeoutMilliseconds: softTimeoutMilliseconds },
        body: withRuntime(browser, async function (scope) {
            const { page } = scope.runtimes.browser;
            await openStaticPage(page);
            await scope.assert(onPage.hasText({ timeout: 60_000 }), page.locator('#status'), 'Payment accepted');
            return scope.assert.collect();
        })
    })
]);
