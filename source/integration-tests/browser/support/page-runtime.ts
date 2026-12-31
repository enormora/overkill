import { loadInstalledPlaywright } from '../../../browser/installed-playwright.ts';
import { openTestDocument } from '../../../browser/page-document.ts';
import { createPageRuntimeFactory, type DefinePageRuntime } from '../../../browser/page-runtime.ts';
import { servedPath, startSourceSite } from './source-site.ts';

export const definePageRuntime: DefinePageRuntime = createPageRuntimeFactory({
    loadPlaywright: loadInstalledPlaywright,
    openDocument: openTestDocument,
    async startHarness() {
        const { close, url } = await startSourceSite();
        const endpointModuleUrl = `${url}${servedPath(import.meta.resolve('./page-endpoint.ts'))}`;
        return { address: { documentUrl: url, endpointModuleUrl }, close };
    }
});
