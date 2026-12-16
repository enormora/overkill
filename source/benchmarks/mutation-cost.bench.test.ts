import { mutationModes } from '../integration-tests/runtime/fixtures/mutation-evidence/mutation-project.test.ts';
import {
    checkoutMutationCostRuntime,
    createMutationCostSuite
} from '../integration-tests/runtime/fixtures/mutation-evidence/mutation-cost-suite.test.ts';

export const testNode = createMutationCostSuite(checkoutMutationCostRuntime, 5, true, mutationModes);
