import { leafRuntimes } from './body-placement.ts';
import type { TestFamilyId } from './identity.ts';
import type { TestBodyResourceAttachments } from './test-body-resource-attachment.ts';
import type { TestPlanCaseExecution } from './test-plan.ts';

export type BrowserWorkload = 'benchmark' | 'property' | 'test';

type BrowserFamilyCase = {
    readonly resourceAttachments: TestBodyResourceAttachments;
    readonly workload: BrowserWorkload;
};

const browserFamilies = {
    benchmark: { workloads: 'Benchmarks', family: 'benchmark' },
    property: null,
    test: { workloads: 'Tests', family: 'integration' }
} as const;

export function plannedWorkload(execution: TestPlanCaseExecution): BrowserWorkload {
    if (execution.kind === 'skip') {
        return 'test';
    }
    return execution.bodyMode === 'benchmark' || execution.bodyMode === 'property' ? execution.bodyMode : 'test';
}

export function describeBrowserFamilyViolation(testCase: BrowserFamilyCase, family: TestFamilyId): string | null {
    const browser = testCase.resourceAttachments.runtimeGraphs.flatMap(leafRuntimes).find(function usesBrowser(leaf) {
        return leaf.bodyTarget !== null;
    });
    if (browser === undefined) {
        return null;
    }
    const required = browserFamilies[testCase.workload];
    if (required === null) {
        return `Runtime "${browser.name}" uses a browser, which property tests do not support.`;
    }
    return required.family === family
        ? null
        : `Runtime "${browser.name}" uses a browser. ${required.workloads} that use a browser need the ` +
            `"${required.family}" test family, not "${family}".`;
}
