import { loadInstalledPlaywright } from '../../browser/installed-playwright.ts';
import { createPlaywrightRuntimeFactory, type DefinePlaywrightRuntime } from '../../browser/playwright-runtime.ts';
import { installNodePlatform } from '../../platform/install-node-platform.ts';

installNodePlatform();

export const definePlaywrightRuntime: DefinePlaywrightRuntime = createPlaywrightRuntimeFactory(
    loadInstalledPlaywright
);

export type { BrowserEngine } from '../../browser/browser-provisioning.ts';
export type { PlaywrightRuntime, PlaywrightRuntimeInput } from '../../browser/playwright-runtime.ts';

export { inPageModules } from '../../browser/in-page-modules.ts';
