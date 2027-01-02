import { suite, table } from '@overkill-dev/test';

import type { IntegrationProfileConfig } from '../../../config/types.ts';
import { orchestrator } from '../../../run/run-orchestrator.entry-point.ts';
import {
    defaultIntegrationProfile,
    defaultRunConfig,
    defaultRunRequest,
    isolatedRunStateDirectory
} from '../../../test-support/run-command-factory.ts';

const failingAcquisitionFixturePath = 'source/integration-tests/runtime/fixtures/failing-acquisition.test.ts';

const executions: Readonly<Record<'supervised-process' | 'worker-pool', IntegrationProfileConfig['execution']>> = {
    'supervised-process': { maxConcurrency: 1, processModel: 'supervised-process', scheduling: 'concurrent' },
    'worker-pool': defaultIntegrationProfile({}).execution
};

export const testNode = suite('Runner error delivery', [
    table({
        title: 'reports a failed resource acquisition once',
        cases: [ 'supervised-process', 'worker-pool' ] as const,
        caseTitle: String,
        async test(scope) {
            const result = await orchestrator.run({
                config: defaultRunConfig({
                    runtimeStateDir: isolatedRunStateDirectory(),
                    profiles: {
                        integration: {
                            ...defaultIntegrationProfile({ timeouts: { collectionMilliseconds: 60_000 } }),
                            execution: executions[scope.parameters]
                        }
                    }
                }),
                cwd: process.cwd(),
                engine: { kind: 'default' },
                request: defaultRunRequest({ paths: [ failingAcquisitionFixturePath ], profile: 'integration' })
            });
            const messages = result.runnerErrors.map(function readMessage(error) {
                return error.message;
            });
            scope.assert.deepEqual(messages, [ 'Resource acquisition failed: connection refused' ]);
            return scope.assert.collect();
        }
    })
]);
