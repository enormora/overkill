import { createClock } from '@enormora/clock';
import { observePageErrors } from '../../in-page/page-error-events.ts';
import { createPageTestRunner, type RunPageTest } from '../../in-page/page-test-runner.ts';
import { installPagePlatform } from '../../platform/install-page-platform.ts';
import {
    createTestPlanFromTestFilesFactory,
    type TestPlanFromTestFilesFactory
} from '../../test-backbone/test-plan.ts';
import { defaultTestNodes } from '../../test-backbone/test-node-registry.ts';

installPagePlatform();

function requirePage(realm: unknown): EventTarget {
    if (!(realm instanceof EventTarget)) {
        throw new TypeError('Run in-page tests in a browser page.');
    }
    return realm;
}

function leaveUnhandled(reason: unknown): void {
    Promise.withResolvers<never>().reject(reason);
}

const { factory, owner } = defaultTestNodes();

export const createTestPlanFromTestFiles: TestPlanFromTestFilesFactory = createTestPlanFromTestFilesFactory(
    owner,
    factory.createRoot
);

export const runPageTest: RunPageTest = createPageTestRunner({
    observeUncaughtErrors(receive) {
        return observePageErrors({ events: requirePage(globalThis), leaveUnhandled }, receive);
    },
    wallClock: createClock()
});

export type { PageTestRequest, PageTestResult, RunPageTest } from '../../in-page/page-test-runner.ts';
export type { LeakCheck, LeakDiagnostics } from '../../test-backbone/leak-diagnostics.ts';
