import type { BrowserContextOptions, Page } from 'playwright-core';
import type { Except } from 'type-fest';
import type { TestDocument } from '../packages/engine/test-backbone.entry-point.ts';
import { defineDocumentRuntime, defineResource } from '../packages/resources/resource-composition.entry-point.ts';
import type {
    EmptyResourceDependencies,
    RuntimeDefinition,
    RuntimeDimensions
} from '../packages/resources/resources.entry-point.ts';
import {
    provisionBrowserSession,
    type BrowserEngine,
    type BrowserLaunchOptions,
    type LoadPlaywright
} from './browser-provisioning.ts';
import type { PageHarnessAddress, StartPageHarness } from './page-harness.ts';

type PageRuntimeInput<Name extends string, Dimensions extends RuntimeDimensions> = {
    readonly name: Name;
    readonly engine: BrowserEngine;
    readonly dimensions: Dimensions & { readonly engine?: never; };
    readonly launch: BrowserLaunchOptions;
    readonly context: Except<BrowserContextOptions, 'javaScriptEnabled' | 'offline'>;
};

type PageRuntime<Name extends string, Dimensions extends RuntimeDimensions> = RuntimeDefinition<
    Name,
    Dimensions & { readonly engine: BrowserEngine; },
    EmptyResourceDependencies
>;

export type DefinePageRuntime = <
    const Name extends string,
    const Dimensions extends RuntimeDimensions
>(input: PageRuntimeInput<Name, Dimensions>) => PageRuntime<Name, Dimensions>;

export type PageRuntimeDependencies = {
    readonly loadPlaywright: LoadPlaywright;
    readonly openDocument: (page: Page, address: PageHarnessAddress) => Promise<TestDocument>;
    readonly startHarness: StartPageHarness;
};

function keepPlaywrightTimeouts(): undefined {
    return undefined;
}

export function createPageRuntimeFactory(dependencies: PageRuntimeDependencies): DefinePageRuntime {
    const { loadPlaywright, openDocument, startHarness } = dependencies;
    const harness = defineResource({
        name: 'page harness',
        scope: 'shared-per-worker',
        requirements: [],
        acquire: startHarness,
        async dispose({ close }) {
            await close();
        }
    });
    return function definePageRuntime({ name, engine, dimensions: declaredDimensions, launch, context }) {
        const dimensions = { ...declaredDimensions, engine };
        const { label, resources: { page } } = provisionBrowserSession(loadPlaywright, {
            name,
            dimensions,
            launch: { engine, options: launch },
            context,
            prepareContext: keepPlaywrightTimeouts
        });
        const document = defineResource({
            name: `${label} document`,
            scope: 'per-case',
            requirements: [],
            dependencies: { harness, page },
            async acquire({ dependencies: opened }) {
                return await openDocument(opened.page, opened.harness.address);
            },
            dispose: null
        });
        return defineDocumentRuntime({ name, dimensions, document });
    };
}
