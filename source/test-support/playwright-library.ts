import type { Browser, BrowserContext, BrowserContextOptions, LaunchOptions, Page } from 'playwright-core';
import type { BrowserEngine, PlaywrightLibrary } from '../browser/browser-provisioning.ts';

type RecordedLaunch = { readonly engine: BrowserEngine; readonly options: LaunchOptions | undefined; };

export type PlaywrightLibraryFixture = {
    readonly contexts: readonly (BrowserContextOptions | undefined)[];
    readonly events: readonly string[];
    readonly launches: readonly RecordedLaunch[];
    readonly loadPlaywright: () => Promise<PlaywrightLibrary>;
    readonly page: Page;
};

type PlaywrightLibraryHooks = { readonly whenLoaded: () => void; readonly whenLaunched: () => void; };

export function createPlaywrightLibrary(hooks: PlaywrightLibraryHooks): PlaywrightLibraryFixture {
    const contexts: (BrowserContextOptions | undefined)[] = [];
    const events: string[] = [];
    const launches: RecordedLaunch[] = [];
    const page = { name: 'page' } as unknown as Page;
    const context = {
        async newPage() {
            events.push('page opened');
            return page;
        },
        async close() {
            events.push('context closed');
        }
    } as unknown as BrowserContext;
    const browser = {
        async newContext(options: Readonly<BrowserContextOptions> | undefined) {
            events.push('context opened');
            contexts.push(options);
            return context;
        },
        async close() {
            events.push('browser closed');
        }
    } as unknown as Browser;

    function createLauncher(engine: BrowserEngine): PlaywrightLibrary[BrowserEngine] {
        return {
            async launch(options) {
                events.push('browser launched');
                launches.push({ engine, options });
                hooks.whenLaunched();
                return browser;
            }
        };
    }

    return {
        contexts,
        events,
        launches,
        page,
        async loadPlaywright() {
            events.push('playwright loaded');
            hooks.whenLoaded();
            return {
                chromium: createLauncher('chromium'),
                firefox: createLauncher('firefox'),
                webkit: createLauncher('webkit')
            };
        }
    };
}
