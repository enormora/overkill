import { createPageRuntimeFactory, type DefinePageRuntime } from '../../../browser/page-runtime.ts';
import { rejectOutsideHostRealm } from '../../../in-page/host-only-resources.ts';

async function rejectPageProvisioning(): Promise<never> {
    return await rejectOutsideHostRealm('page');
}

export const definePageRuntime: DefinePageRuntime = createPageRuntimeFactory({
    loadPlaywright: rejectPageProvisioning,
    openDocument: rejectPageProvisioning,
    startHarness: rejectPageProvisioning
});
