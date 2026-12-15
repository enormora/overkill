import { randomBytes } from 'node:crypto';
import { test } from '@overkill-dev/test';

import { createDeterministicRunOrchestratorWithSeed } from '../../../test-support/create-deterministic-run-orchestrator.ts';
import {
    defaultMicrotestProfile,
    defaultRunConfig,
    defaultRunRequest
} from '../../../test-support/run-command-factory.ts';

const passingFixturePath = 'source/integration-tests/runtime/fixtures/passing.test.ts';
const defaultConfig = defaultRunConfig({
    profiles: {
        microtest: defaultMicrotestProfile({
            execution: { processModel: 'in-process' }
        })
    }
});
const defaultRequest = defaultRunRequest({ paths: [ passingFixturePath ] });

export const testNode = test(
    'orchestrator.run() generates in-process seeds outside runtime policy monitoring',
    async function (scope) {
        const runOrchestrator = createDeterministicRunOrchestratorWithSeed(function createRandomSeed() {
            return randomBytes(8).readBigUInt64BE();
        });
        const result = await runOrchestrator.run({
            config: defaultConfig,
            cwd: '/project',
            engine: { kind: 'default' },
            request: {
                ...defaultRequest,
                seed: { value: null }
            }
        });

        scope.assert.deepEqual(result.runnerErrors, []);
        scope.assert.equal(result.summary.passed, 1);

        return scope.assert.collect();
    }
);
