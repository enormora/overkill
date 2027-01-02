import type { Browser, BrowserContext, BrowserContextOptions, LaunchOptions, Page } from 'playwright-core';
import type { BrowserEngine, LoadPlaywright, PlaywrightLibrary } from '../browser/browser-provisioning.ts';

type RecordedLaunch = { readonly engine: BrowserEngine; readonly options: LaunchOptions | undefined; };

export type PlaywrightLibraryFixture = {
    readonly contexts: readonly (BrowserContextOptions | undefined)[];
    readonly events: readonly string[];
    readonly launches: readonly RecordedLaunch[];
    readonly defaultTimeouts: readonly number[];
    readonly loadPlaywright: LoadPlaywright;
    readonly page: Page;
};

type PlaywrightLibrarySetup = {
    readonly version: string | null;
    readonly whenLoaded: () => void;
    readonly whenLaunched: () => void;
};

export function createPlaywrightLibrary(setup: PlaywrightLibrarySetup): PlaywrightLibraryFixture {
    const contexts: (BrowserContextOptions | undefined)[] = [];
    const events: string[] = [];
    const launches: RecordedLaunch[] = [];
    const defaultTimeouts: number[] = [];
    const page = { name: 'page' } as unknown as Page;
    const context = {
        async newPage() {
            events.push('page opened');
            return page;
        },
        setDefaultTimeout(timeout: number) {
            defaultTimeouts.push(timeout);
        },
        async close() {
            events.push('context closed');
        }
    } as unknown as BrowserContext;

    function createBrowser(engine: BrowserEngine): Browser {
        return {
            async newContext(options: Readonly<BrowserContextOptions> | undefined) {
                events.push('context opened');
                contexts.push(options);
                return context;
            },
            async close() {
                events.push('browser closed');
            },
            version() {
                return `${engine} version`;
            }
        } as unknown as Browser;
    }

    function createLauncher(engine: BrowserEngine): PlaywrightLibrary[BrowserEngine] {
        return {
            async launch(options) {
                events.push('browser launched');
                launches.push({ engine, options });
                setup.whenLaunched();
                return createBrowser(engine);
            }
        };
    }

    return {
        contexts,
        defaultTimeouts,
        events,
        launches,
        page,
        async loadPlaywright() {
            events.push('playwright loaded');
            setup.whenLoaded();
            return {
                version: setup.version,
                library: {
                    chromium: createLauncher('chromium'),
                    firefox: createLauncher('firefox'),
                    webkit: createLauncher('webkit')
                }
            };
        }
    };
}
