import { mutationModes, resolveMutationModules } from './mutation-project.test.ts';
import { createMutationCostSuite } from './mutation-cost-suite.test.ts';

const buildPath = import.meta.url.endsWith('.ts') ? '../../../../../target/build/source/' : '../../../../';
const build = new URL(buildPath, import.meta.url);
const driverModule = new URL(
    'integration-tests/runtime/fixtures/mutation-evidence/mutation-cost-evidence.test.js',
    build
);
const runtime = {
    driverModule: driverModule.href,
    modules: resolveMutationModules(new URL('packages/', build), 'js')
};

export const testNode = createMutationCostSuite(runtime, 5, true, mutationModes);
