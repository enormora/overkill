import type { Browser, BrowserContext, BrowserContextOptions, BrowserType, LaunchOptions, Page } from 'playwright-core';
import type { Except } from 'type-fest';
import { defineResource, recordComponentVersions } from '../packages/resources/resource-composition.entry-point.ts';
import type {
    EmptyResourceDependencies,
    ResourceDefinition,
    RuntimeDimensions
} from '../packages/resources/resources.entry-point.ts';

export type BrowserEngine = 'chromium' | 'firefox' | 'webkit';
export type PlaywrightLibrary = Readonly<Record<BrowserEngine, Pick<BrowserType, 'launch'>>>;
export type LoadedPlaywright = { readonly library: PlaywrightLibrary; readonly version: string | null; };
export type LoadPlaywright = () => Promise<LoadedPlaywright>;

type SignalOption = 'handleSIGHUP' | 'handleSIGINT' | 'handleSIGTERM';
export type BrowserLaunchOptions = Except<LaunchOptions, SignalOption>;
type BrowserLaunch = { readonly engine: BrowserEngine; readonly options: BrowserLaunchOptions; };

type BrowserProcessResource = ResourceDefinition<string, Browser, EmptyResourceDependencies>;
type BrowserContextResource = ResourceDefinition<
    string,
    BrowserContext,
    { readonly process: BrowserProcessResource; }
>;
type BrowserPageResource = ResourceDefinition<string, Page, { readonly context: BrowserContextResource; }>;

export type BrowserSessionResources = {
    readonly context: BrowserContextResource;
    readonly page: BrowserPageResource;
};

export type BrowserSessionInput = {
    readonly name: string;
    readonly dimensions: RuntimeDimensions;
    readonly launch: BrowserLaunch;
    readonly context: BrowserContextOptions;
    readonly prepareContext: (context: BrowserContext) => void;
};

type BrowserSession = { readonly label: string; readonly resources: BrowserSessionResources; };

const runnerOwnedSignals = { handleSIGHUP: false, handleSIGINT: false, handleSIGTERM: false } as const;

async function launchBrowser(
    loadPlaywright: LoadPlaywright,
    launch: BrowserLaunch,
    signal: AbortSignal
): Promise<Browser> {
    const { library, version } = await loadPlaywright();
    signal.throwIfAborted();
    const browser = await library[launch.engine].launch({ ...launch.options, ...runnerOwnedSignals });
    if (signal.aborted) {
        await browser.close();
        signal.throwIfAborted();
    }
    recordComponentVersions([
        { name: 'playwright-core', version },
        { name: launch.engine, version: browser.version() }
    ]);
    return browser;
}

function describeRuntimeVariant(name: string, dimensions: RuntimeDimensions): string {
    const labels = Object.entries(dimensions).map(function describeDimension([ dimension, value ]) {
        return `${dimension}=${value}`;
    });
    return `${name}[${labels.join(',')}]`;
}

function defineBrowserProcess(
    label: string,
    loadPlaywright: LoadPlaywright,
    launch: BrowserLaunch
): BrowserProcessResource {
    return defineResource({
        name: `${label} process`,
        scope: 'shared-per-worker',
        requirements: [],
        async acquire({ signal }) {
            return await launchBrowser(loadPlaywright, launch, signal);
        },
        async dispose(browser) {
            await browser.close();
        }
    });
}

function defineSessionResources(
    label: string,
    browserProcess: BrowserProcessResource,
    session: Pick<BrowserSessionInput, 'context' | 'prepareContext'>
): BrowserSessionResources {
    const context: BrowserContextResource = defineResource({
        name: `${label} context`,
        scope: 'per-case',
        requirements: [],
        dependencies: { process: browserProcess },
        async acquire({ dependencies }) {
            const browserContext = await dependencies.process.newContext(session.context);
            session.prepareContext(browserContext);
            return browserContext;
        },
        async dispose(browserContext) {
            await browserContext.close();
        }
    });
    const page: BrowserPageResource = defineResource({
        name: `${label} page`,
        scope: 'per-case',
        requirements: [],
        dependencies: { context },
        async acquire({ dependencies }) {
            return await dependencies.context.newPage();
        },
        dispose: null
    });
    return { context, page };
}

export function provisionBrowserSession(
    loadPlaywright: LoadPlaywright,
    input: BrowserSessionInput
): BrowserSession {
    const label = describeRuntimeVariant(input.name, input.dimensions);
    const browserProcess = defineBrowserProcess(label, loadPlaywright, input.launch);
    return { label, resources: defineSessionResources(label, browserProcess, input) };
}
