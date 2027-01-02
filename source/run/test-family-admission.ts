import {
    describeBrowserFamilyViolation,
    plannedWorkload,
    type BrowserWorkload
} from '../test-backbone/browser-family-boundary.ts';
import {
    hasAttachedResourceDescriptors,
    type TestBodyResourceAttachments
} from '../test-backbone/test-body-resource-attachment.ts';
import { describeCaseProblem, type CaseId } from '../test-backbone/identity.ts';
import type { TestPlanCase } from '../test-backbone/test-plan.ts';
import { RunCollectionError } from './run-errors.ts';
import type { CollectedRunCase, RunTestFamily } from './run-types.ts';

type FamilyBoundCase = {
    readonly id: CaseId;
    readonly resourceAttachments: TestBodyResourceAttachments;
    readonly testFamily: string | null;
};

export function rejectCase(id: CaseId, problem: string): never {
    throw new RunCollectionError(describeCaseProblem(id, problem), { cause: null }, 'loader');
}

function assertAuthoredFamily(testCase: FamilyBoundCase, expectedFamily: RunTestFamily): void {
    const { id, testFamily } = testCase;
    if (testFamily !== null && testFamily !== expectedFamily) {
        rejectCase(id, `Run profile "${expectedFamily}" cannot run test case authored for "${testFamily}".`);
    }
}

function assertFamilySupportsResources(
    testCase: FamilyBoundCase,
    expectedFamily: RunTestFamily
): void {
    const { id, resourceAttachments } = testCase;
    if (
        (expectedFamily === 'microtest' || expectedFamily === 'property') &&
        hasAttachedResourceDescriptors(resourceAttachments)
    ) {
        rejectCase(id, `Run profile "${expectedFamily}" cannot run test cases with resource descriptors.`);
    }
}

function assertFamilySupportsBrowser(
    testCase: FamilyBoundCase,
    workload: BrowserWorkload,
    expectedFamily: RunTestFamily
): void {
    const { id, resourceAttachments } = testCase;
    const violation = describeBrowserFamilyViolation({ resourceAttachments, workload }, expectedFamily);
    if (violation !== null) {
        rejectCase(id, violation);
    }
}

function assertCaseMatchesTestFamily(
    testCase: FamilyBoundCase,
    workload: BrowserWorkload,
    expectedFamily: RunTestFamily
): void {
    assertAuthoredFamily(testCase, expectedFamily);
    assertFamilySupportsBrowser(testCase, workload, expectedFamily);
    assertFamilySupportsResources(testCase, expectedFamily);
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

export function assertCollectedCaseMatchesTestFamily(
    id: CaseId,
    testCase: CollectedRunCase,
    expectedFamily: RunTestFamily
): void {
    const { resourceAttachments, testFamily } = testCase;
    const workload = collectedWorkload(testCase);
    assertCaseMatchesTestFamily({ id, resourceAttachments, testFamily }, workload, expectedFamily);
}
