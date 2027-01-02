import { describeBrowserFamilyViolation, plannedWorkload } from '../test-backbone/browser-family-boundary.ts';
import { describeCaseProblem, type CaseId } from '../test-backbone/identity.ts';
import { hasAttachedResourceDescriptors } from '../test-backbone/test-body-resource-attachment.ts';
import type { TestPlanCase } from '../test-backbone/test-plan.ts';
import type { DefinedTestFamily } from './test-family.ts';

function rejectFamilyCase(id: CaseId, problem: string): never {
    throw new TypeError(describeCaseProblem(id, problem));
}

function validateCasePolicy(testCase: TestPlanCase, family: DefinedTestFamily): void {
    if (testCase.controls.capture !== null && !family.features.profileOptions.includes('capture')) {
        rejectFamilyCase(testCase.id, 'The selected family does not support capture.');
    }
    if (
        hasAttachedResourceDescriptors(testCase.resourceAttachments) &&
        !family.features.profileOptions.includes('resources')
    ) {
        rejectFamilyCase(testCase.id, 'The selected family does not support resources.');
    }
}

function validateBrowserFamily(testCase: TestPlanCase, family: DefinedTestFamily): void {
    const { execution, resourceAttachments } = testCase;
    const violation = describeBrowserFamilyViolation(
        { resourceAttachments, workload: plannedWorkload(execution) },
        family.id
    );
    if (violation !== null) {
        rejectFamilyCase(testCase.id, violation);
    }
}

export function validateFamilyCase(testCase: TestPlanCase, family: DefinedTestFamily): void {
    if (testCase.execution.kind === 'skip') {
        return;
    }
    if (testCase.testFamily !== null && testCase.testFamily !== family.id) {
        rejectFamilyCase(
            testCase.id,
            `Case requires test family "${testCase.testFamily}", not "${family.id}".`
        );
    }
    validateBrowserFamily(testCase, family);
    validateCasePolicy(testCase, family);
}
