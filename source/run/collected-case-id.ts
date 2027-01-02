import { createCaseId, type CaseId } from '../test-backbone/identity.ts';
import type { CollectedRunCase } from './run-types.ts';

export function collectedCaseId(file: string, testCase: CollectedRunCase): CaseId {
    return createCaseId(
        file,
        testCase.suitePath.map(function toTitle(entry) {
            return entry.title;
        }),
        testCase.title,
        testCase.params
    );
}
