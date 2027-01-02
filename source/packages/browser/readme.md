# @overkill-dev/browser

Browser runtimes and page checks for Overkill integration tests.

| You want to                    | Use                       | Test body runs in | Test receives                     |
| ------------------------------ | ------------------------- | ----------------- | --------------------------------- |
| Control a page as a user would | `definePlaywrightRuntime` | Node              | Playwright's `page` and `context` |

The runner cannot run test bodies inside the browser page yet. The building blocks
for a harness that does are described in [In-page building blocks](#in-page-building-blocks).

## Install

```sh
npm install -D @overkill-dev/test @overkill-dev/browser playwright-core
npx playwright-core install chromium
```

`playwright-core` is a peer dependency, so your project picks its version.
[Page checks](#page-checks) also need `playwright`, in the same version:

```sh
npm install -D playwright
```

Playwright's types need the `DOM` entry in the `lib` option of the `tsconfig.json`
that covers your browser tests.

## Usage

Define the runtime once in a shared module:

```ts
// tests/browser.ts
import { definePlaywrightRuntime } from '@overkill-dev/browser';

export const browser = definePlaywrightRuntime({
    name: 'browser',
    engine: 'chromium',
    dimensions: {},
    launch: {},
    context: { locale: 'en-GB' },
    appGuards: 'off'
});
```

Attach it in an integration profile and use Playwright's own API:

```ts
import { onPage } from '@overkill-dev/browser/playwright';
import { test } from '@overkill-dev/test';
import { composeRuntimes, withRuntime } from '@overkill-dev/test/resources';
import { app } from './app.ts';
import { browser } from './browser.ts';

export const testNode = test(
    'shows a declined payment',
    withRuntime(composeRuntimes(app, browser), async (scope) => {
        const { page } = scope.runtimes.browser;
        await page.goto(scope.runtimes.app.server.baseUrl);
        await page.getByRole('button', { name: 'Pay' }).click();
        await scope.assert(onPage.hasText(), page.getByRole('alert'), 'Payment declined');
        return scope.assert.collect();
    })
);
```

`launch` and `context` take Playwright's launch and context options. `{}` keeps
Playwright's defaults. The runner handles process signals, so the `handleSIG*`
launch options are not available.

`appGuards: 'off'` is required. Overkill does not restrict network traffic or
fail on console errors yet, so tests can reach any address.

## Page checks

The checks of `onPage` wait until the page shows what the test expects. Pass the
kind of check, then a Playwright locator, then the expected value:

```ts
await scope.assert(onPage.visible(), alert);
await scope.assert(onPage.hasText(), alert, 'Payment declined');
await scope.assert(onPage.hasText({ timeout: 4000 }), report, /ready/i);
await scope.assert(onPage.hasAttribute(), link, { name: 'href', value: '/pay' });
```

| Check                  | Playwright's `expect(locator)`                      |
| ---------------------- | --------------------------------------------------- |
| `visible`, `hidden`    | `toBeVisible`, `toBeHidden`                         |
| `attached`, `detached` | `toBeAttached`, `toBeAttached({ attached: false })` |
| `hasText`              | `toHaveText`                                        |
| `hasValue`             | `toHaveValue`                                       |
| `hasAttribute`         | `toHaveAttribute`                                   |

Each check calls that matcher, so waiting, whitespace, and regular expressions
work exactly as in Playwright. For other states, use a locator that describes
them: `page.getByRole('checkbox', { checked: true })` with `onPage.visible()`.

A failed check reports the expected value, the last value on the page, and
Playwright's message. If the page was closed, Playwright reports an empty value
and does not mention the closed page.

### Timeouts

A check uses the first limit that is set:

1. `timeout` of the check, in milliseconds
2. `defaultTimeout` of `definePlaywrightRuntime`
3. the time left until the test's soft timeout, minus a reserve of one second or
    a fifth of that time, whichever is shorter

The reserve lets the check report its own failure before the test times out.
Without a soft timeout, Playwright's defaults apply.

`defaultTimeout` also limits Playwright's own actions and navigation. Without it,
they get the time left when the browser context opens, minus the same reserve.
`page.setDefaultTimeout()` changes the limit for actions, not for checks.

## What Playwright and Overkill each own

| Playwright                       | Overkill                                           |
| -------------------------------- | -------------------------------------------------- |
| Actions, locators, and waiting   | Starting and closing browsers, contexts, and pages |
| The browser builds it can launch | Checks, measurements, retries, and reports         |

Overkill adds no action or locator API of its own. Page checks take Playwright's
locators and leave the waiting to Playwright. Guards for network traffic and
console errors will belong to Overkill, but do not exist yet.

Run results and run records list the versions of `playwright-core` and the browser
under `resourceVersions`. `overkill history compare` shows when they differ between
two runs.

A benchmark that measures `locator.click()` gets the duration of the Playwright
command as seen from Node, including the time Playwright waits for the element.
It is not the input latency inside the page.

## Test families

Planning checks the family before any browser starts:

- Tests with a browser runtime need an `integration` profile.
- Benchmarks with a browser runtime need a `benchmark` profile.
- Property tests cannot use a browser runtime.

## Lifetime

- Each worker launches one browser process and reuses it.
- Each attempt, including a retry, gets a new context and page. Cookies and
    storage never carry over.
- Two different runtimes with the same name and dimensions cannot share a worker.
    Import one shared definition instead of repeating it per file.
- A hard timeout ends the browser together with its worker. Playwright cannot clean
    up in that case, so the browser's temporary profile stays in the system's
    temporary directory.

## Several browsers or devices

Use a runtime matrix. The engine is added to the runtime dimensions:

```ts
import { definePlaywrightRuntime } from '@overkill-dev/browser';
import { defineRuntimeMatrix } from '@overkill-dev/test/resources';
import { devices } from 'playwright-core';

export const browser = defineRuntimeMatrix({
    name: 'browser',
    shared: { name: 'browser', launch: {}, appGuards: 'off' } as const,
    variants: {
        desktop: (shared) =>
            definePlaywrightRuntime({
                ...shared,
                engine: 'chromium',
                dimensions: { device: 'desktop' },
                context: {}
            }),
        mobile: (shared) =>
            definePlaywrightRuntime({
                ...shared,
                engine: 'webkit',
                dimensions: { device: 'mobile' },
                context: { ...devices['iPhone 15'] }
            })
    }
});
```

Run one variant with `overkill run --runtime browser:mobile`.

## In-page building blocks

These exports are for authors of browser harnesses, not for test files.

`inPageModules` maps each public module name to the edition that runs in a page:

```ts
import { inPageModules } from '@overkill-dev/browser';

inPageModules['@overkill-dev/test']; // '@overkill-dev/test/in-page'
```

Turn it into an import map or bundler aliases, so test files keep their normal
imports. Then run one planned test inside the page:

```ts
import { createTestPlanFromTestFiles, runPageTest } from '@overkill-dev/browser/in-page';
import { testNode } from './price.test.js';

const plan = createTestPlanFromTestFiles({
    files: [ { file: 'tests/price.test.ts', testNode } ],
    root: { annotations: {}, controls: {}, title: 'page' }
});

const { executed, leakDiagnostics } = await runPageTest({
    plan,
    work: plan.cases[0].workId,
    attempt: { index: 0 },
    seed: 0n,
    signal: new AbortController().signal,
    timeoutMilliseconds: 5000
});
```

- Use the same project-relative `file` as on the server. It is part of the test's
    identity and seed.
- A page runs one test at a time. A second call while a test runs is rejected.
- An uncaught error is blamed on the running test only if that test is the first
    in the document. After such a crash, load a new page.
- A page cannot check for leaked promises or resources. `leakDiagnostics` says so.
