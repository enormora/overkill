import type { BrowserContextOptions } from 'playwright-core';
import { defineBrowserDrivingRuntime } from '../packages/resources/resource-composition.entry-point.ts';
import type { RuntimeDefinition, RuntimeDimensions } from '../packages/resources/resources.entry-point.ts';
import {
    provisionBrowserSession,
    type BrowserEngine,
    type BrowserLaunchOptions,
    type BrowserSessionResources,
    type LoadPlaywright
} from './browser-provisioning.ts';
import { assertWaitTimeout, limitWaits } from './wait-timeout.ts';

export type PlaywrightRuntimeInput<Name extends string, Dimensions extends RuntimeDimensions> = {
    readonly name: Name;
    readonly engine: BrowserEngine;
    readonly dimensions: Dimensions & { readonly engine?: never; };
    readonly launch: BrowserLaunchOptions;
    readonly context: BrowserContextOptions;
    readonly appGuards: 'off';
    readonly defaultTimeout?: number | undefined;
};

export type PlaywrightRuntime<Name extends string, Dimensions extends RuntimeDimensions> = RuntimeDefinition<
    Name,
    Dimensions & { readonly engine: BrowserEngine; },
    BrowserSessionResources
>;

export type DefinePlaywrightRuntime = <
    const Name extends string,
    const Dimensions extends RuntimeDimensions
>(input: PlaywrightRuntimeInput<Name, Dimensions>) => PlaywrightRuntime<Name, Dimensions>;

export function createPlaywrightRuntimeFactory(loadPlaywright: LoadPlaywright): DefinePlaywrightRuntime {
    return function definePlaywrightRuntime(input) {
        const { name, engine, dimensions: declaredDimensions, launch, context, defaultTimeout } = input;
        assertWaitTimeout(defaultTimeout, 'defaultTimeout');
        const dimensions = { ...declaredDimensions, engine };
        const { resources } = provisionBrowserSession(loadPlaywright, {
            name,
            dimensions,
            launch: { engine, options: launch },
            context,
            prepareContext(browserContext) {
                limitWaits(browserContext, defaultTimeout);
            }
        });
        return defineBrowserDrivingRuntime({ name, dimensions, requirements: [], resources });
    };
}
