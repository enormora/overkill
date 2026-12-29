import type { Browser, BrowserContext, BrowserContextOptions, BrowserType, LaunchOptions, Page } from 'playwright-core';
import type { Except } from 'type-fest';
import {
    defineResource,
    type EmptyResourceDependencies,
    type ResourceDefinition,
    type RuntimeDefinition,
    type RuntimeDimensions
} from '../packages/resources/resources.entry-point.ts';
import { defineHostRuntime } from '../packages/resources/resource-composition.entry-point.ts';

export type BrowserEngine = 'chromium' | 'firefox' | 'webkit';
export type PlaywrightLibrary = Readonly<Record<BrowserEngine, Pick<BrowserType, 'launch'>>>;

type SignalOption = 'handleSIGHUP' | 'handleSIGINT' | 'handleSIGTERM';

export type PlaywrightRuntimeInput<Name extends string, Dimensions extends RuntimeDimensions> = {
    readonly name: Name;
    readonly engine: BrowserEngine;
    readonly dimensions: Dimensions & { readonly engine?: never; };
    readonly launch: Except<LaunchOptions, SignalOption>;
    readonly context: BrowserContextOptions;
    readonly appGuards: 'off';
};

type BrowserProcessResource = ResourceDefinition<string, Browser, EmptyResourceDependencies>;
type BrowserContextResource = ResourceDefinition<
    string,
    BrowserContext,
    { readonly process: BrowserProcessResource; }
>;
type BrowserPageResource = ResourceDefinition<string, Page, { readonly context: BrowserContextResource; }>;

type PlaywrightRuntimeResources = {
    readonly context: BrowserContextResource;
    readonly page: BrowserPageResource;
};

export type PlaywrightRuntime<Name extends string, Dimensions extends RuntimeDimensions> = RuntimeDefinition<
    Name,
    Dimensions & { readonly engine: BrowserEngine; },
    PlaywrightRuntimeResources
>;

export type DefinePlaywrightRuntime = <
    const Name extends string,
    const Dimensions extends RuntimeDimensions
>(input: PlaywrightRuntimeInput<Name, Dimensions>) => PlaywrightRuntime<Name, Dimensions>;

type LoadPlaywright = () => Promise<PlaywrightLibrary>;
type BrowserLaunch = { readonly engine: BrowserEngine; readonly options: Except<LaunchOptions, SignalOption>; };

const runnerOwnedSignals = { handleSIGHUP: false, handleSIGINT: false, handleSIGTERM: false } as const;

async function launchBrowser(
    loadPlaywright: LoadPlaywright,
    launch: BrowserLaunch,
    signal: AbortSignal
): Promise<Browser> {
    const playwright = await loadPlaywright();
    signal.throwIfAborted();
    const browser = await playwright[launch.engine].launch({ ...launch.options, ...runnerOwnedSignals });
    if (signal.aborted) {
        await browser.close();
        signal.throwIfAborted();
    }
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

function defineBrowserSession(
    label: string,
    browserProcess: BrowserProcessResource,
    contextOptions: BrowserContextOptions
): PlaywrightRuntimeResources {
    const context: BrowserContextResource = defineResource({
        name: `${label} context`,
        scope: 'per-case',
        requirements: [],
        dependencies: { process: browserProcess },
        async acquire({ dependencies }) {
            return await dependencies.process.newContext(contextOptions);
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

export function createPlaywrightRuntimeFactory(loadPlaywright: LoadPlaywright): DefinePlaywrightRuntime {
    return function definePlaywrightRuntime({ name, engine, dimensions: declaredDimensions, launch, context }) {
        const dimensions = { ...declaredDimensions, engine };
        const label = describeRuntimeVariant(name, dimensions);
        const browserProcess = defineBrowserProcess(label, loadPlaywright, { engine, options: launch });
        const resources = defineBrowserSession(label, browserProcess, context);
        return defineHostRuntime({ name, dimensions, requirements: [], resources });
    };
}
