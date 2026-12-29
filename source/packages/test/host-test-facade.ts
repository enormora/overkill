import type { RunIfMain } from './authoring-test-data.ts';
import { testFacadeFactory, type CreateTestFacade } from './test-authoring.ts';

export const runIfMain: RunIfMain = async function (meta, testNode, options) {
    if (!meta.main) {
        return;
    }

    const runModule = await import('../run/run.entry-point.ts');

    await runModule.runIfMain(meta, testNode, options);
};

export const createTestFacade: CreateTestFacade = testFacadeFactory(runIfMain);
