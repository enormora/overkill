import { describeBrowserFamilyViolation, plannedWorkload } from '../test-backbone/browser-family-boundary.ts';
import { hasAttachedResourceDescriptors } from '../test-backbone/test-body-resource-attachment.ts';
import type { TestPlanCase } from '../test-backbone/test-plan.ts';
import type { DefinedTestFamily } from './test-family.ts';

function validateCasePolicy(testCase: TestPlanCase, family: DefinedTestFamily): void {
    if (testCase.controls.capture !== null && !family.features.profileOptions.includes('capture')) {
        throw new TypeError('The selected family does not support capture.');
    }
    if (
        hasAttachedResourceDescriptors(testCase.resourceAttachments) &&
        !family.features.profileOptions.includes('resources')
    ) {
        throw new TypeError('The selected family does not support resources.');
    }
}

function validateBrowserFamily(testCase: TestPlanCase, family: DefinedTestFamily): void {
    const { execution, resourceAttachments } = testCase;
    const violation = describeBrowserFamilyViolation(
        { resourceAttachments, workload: plannedWorkload(execution) },
        family.id
    );
    if (violation !== null) {
        throw new TypeError(violation);
    }
}

export function validateFamilyCase(testCase: TestPlanCase, family: DefinedTestFamily): void {
    if (testCase.execution.kind === 'skip') {
        return;
    }
    if (testCase.testFamily !== null && testCase.testFamily !== family.id) {
        throw new TypeError(`Case requires test family "${testCase.testFamily}", not "${family.id}".`);
    }
    validateBrowserFamily(testCase, family);
    validateCasePolicy(testCase, family);
}
