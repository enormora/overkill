import { runsInBrowserDocument } from './body-placement.ts';
import type { TestPlan } from './test-plan.ts';

export type LeakCheck = {
    readonly kind: 'observed';
} | {
    readonly kind: 'unavailable';
    readonly reason: string;
};

export type LeakDiagnostics = {
    readonly activeResources: LeakCheck;
    readonly promises: LeakCheck;
};

export const pageLeakDiagnostics: LeakDiagnostics = Object.freeze({
    activeResources: { kind: 'unavailable', reason: 'A browser page cannot list its active resources.' },
    promises: { kind: 'unavailable', reason: 'A browser page cannot observe pending promises.' }
});

export function leakDiagnosticsForPlan(testPlan: TestPlan, host: LeakDiagnostics): LeakDiagnostics {
    const runsInPage = testPlan.cases.some(function executesInPage(testCase) {
        return testCase.execution.kind !== 'skip' && runsInBrowserDocument(testCase.workId);
    });
    return runsInPage ? pageLeakDiagnostics : host;
}
