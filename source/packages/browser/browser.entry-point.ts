import { createPlaywrightRuntimeFactory, type DefinePlaywrightRuntime } from '../../browser/playwright-runtime.ts';

export const definePlaywrightRuntime: DefinePlaywrightRuntime = createPlaywrightRuntimeFactory(
    async function loadPlaywright() {
        return await import('playwright-core');
    }
);

export type {
    BrowserEngine,
    PlaywrightRuntime,
    PlaywrightRuntimeInput
} from '../../browser/playwright-runtime.ts';
