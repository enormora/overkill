import { mutationModes } from './mutation-project.test.ts';
import { checkoutMutationCostRuntime, createMutationCostSuite } from './mutation-cost-suite.test.ts';

export const testNode = createMutationCostSuite(checkoutMutationCostRuntime, 5, true, mutationModes);
