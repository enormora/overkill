import {
    describeBrowserFamilyViolation,
    plannedWorkload,
    type BrowserWorkload
} from '../test-backbone/browser-family-boundary.ts';
import {
    hasAttachedResourceDescriptors,
    type TestBodyResourceAttachments
} from '../test-backbone/test-body-resource-attachment.ts';
import type { TestPlanCase } from '../test-backbone/test-plan.ts';
import { RunCollectionError } from './run-errors.ts';
import type { CollectedRunCase, RunTestFamily } from './run-types.ts';

type FamilyBoundCase = {
    readonly resourceAttachments: TestBodyResourceAttachments;
    readonly testFamily: string | null;
};

function assertAuthoredFamily(testFamily: string | null, expectedFamily: RunTestFamily): void {
    if (testFamily !== null && testFamily !== expectedFamily) {
        throw new RunCollectionError(
            `Run profile "${expectedFamily}" cannot run test case authored for "${testFamily}".`,
            { cause: null },
            'loader'
        );
    }
}

function assertFamilySupportsResources(
    resourceAttachments: TestBodyResourceAttachments,
    expectedFamily: RunTestFamily
): void {
    if (
        (expectedFamily === 'microtest' || expectedFamily === 'property') &&
        hasAttachedResourceDescriptors(resourceAttachments)
    ) {
        throw new RunCollectionError(
            `Run profile "${expectedFamily}" cannot run test cases with resource descriptors.`,
            { cause: null },
            'loader'
        );
    }
}

function assertFamilySupportsBrowser(
    resourceAttachments: TestBodyResourceAttachments,
    workload: BrowserWorkload,
    expectedFamily: RunTestFamily
): void {
    const violation = describeBrowserFamilyViolation({ resourceAttachments, workload }, expectedFamily);
    if (violation !== null) {
        throw new RunCollectionError(violation, { cause: null }, 'loader');
    }
}

function assertCaseMatchesTestFamily(
    testCase: FamilyBoundCase,
    workload: BrowserWorkload,
    expectedFamily: RunTestFamily
): void {
    assertAuthoredFamily(testCase.testFamily, expectedFamily);
    assertFamilySupportsBrowser(testCase.resourceAttachments, workload, expectedFamily);
    assertFamilySupportsResources(testCase.resourceAttachments, expectedFamily);
}

function collectedWorkload(testCase: CollectedRunCase): BrowserWorkload {
    if (testCase.benchmark !== null) {
        return 'benchmark';
    }
    return testCase.property === null ? 'test' : 'property';
}

export function assertPlannedCaseMatchesTestFamily(testCase: TestPlanCase, expectedFamily: RunTestFamily): void {
    assertCaseMatchesTestFamily(testCase, plannedWorkload(testCase.execution), expectedFamily);
}

export function assertCollectedCaseMatchesTestFamily(testCase: CollectedRunCase, expectedFamily: RunTestFamily): void {
    assertCaseMatchesTestFamily(testCase, collectedWorkload(testCase), expectedFamily);
}
