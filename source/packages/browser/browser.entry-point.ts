import { createPlaywrightRuntimeFactory, type DefinePlaywrightRuntime } from '../../browser/playwright-runtime.ts';
import { installNodePlatform } from '../../platform/install-node-platform.ts';

installNodePlatform();

export const definePlaywrightRuntime: DefinePlaywrightRuntime = createPlaywrightRuntimeFactory(
    async function loadPlaywright() {
        return await import('playwright-core');
    }
);

export type { BrowserEngine } from '../../browser/browser-provisioning.ts';
export type { PlaywrightRuntime, PlaywrightRuntimeInput } from '../../browser/playwright-runtime.ts';

export { inPageModules } from '../../browser/in-page-modules.ts';
