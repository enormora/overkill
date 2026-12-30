import {
    hasAttachedResourceDescriptors,
    type TestBodyResourceAttachments
} from '../test-backbone/test-body-resource-attachment.ts';
import { RunCollectionError } from './run-errors.ts';
import type { RunTestFamily } from './run-types.ts';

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

export function assertCaseMatchesTestFamily(testCase: FamilyBoundCase, expectedFamily: RunTestFamily): void {
    assertAuthoredFamily(testCase.testFamily, expectedFamily);
    assertFamilySupportsResources(testCase.resourceAttachments, expectedFamily);
}
