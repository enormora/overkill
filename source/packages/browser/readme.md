# @overkill-dev/browser

Browser runtimes for Overkill integration tests.

| You want to                    | Use                       | Test body runs in | Test receives                     |
| ------------------------------ | ------------------------- | ----------------- | --------------------------------- |
| Control a page as a user would | `definePlaywrightRuntime` | Node              | Playwright's `page` and `context` |

Running the test body inside the browser page is not supported yet.

## Install

```sh
npm install -D @overkill-dev/test @overkill-dev/browser playwright-core
npx playwright-core install chromium
```

`playwright-core` is a peer dependency, so your project picks its version.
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
        scope.assert.equal(await page.getByRole('alert').textContent(), 'Payment declined');
        return scope.assert.collect();
    })
);
```

`launch` and `context` take Playwright's launch and context options. `{}` keeps
Playwright's defaults. The runner handles process signals, so the `handleSIG*`
launch options are not available.

`appGuards: 'off'` is required. Overkill does not restrict network traffic or
fail on console errors yet, so tests can reach any address.

## Lifetime

- Each worker launches one browser process and reuses it.
- Each attempt, including a retry, gets a new context and page. Cookies and
    storage never carry over.
- Two different runtimes with the same name and dimensions cannot share a worker.
    Import one shared definition instead of repeating it per file.
- Microtest profiles reject browser runtimes.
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
