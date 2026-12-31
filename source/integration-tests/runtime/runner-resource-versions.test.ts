import { suite, table } from '@overkill-dev/test';
import type { IntegrationExecution } from '../../config/types.ts';
import type { RunResult } from '../../engine/run-result.ts';
import { orchestrator } from '../../run/run-orchestrator.entry-point.ts';
import { executionTitle } from '../../test-support/execution-profile-title.ts';
import {
    defaultIntegrationProfile,
    defaultRunConfig,
    defaultRunRequest,
    isolatedRunStateDirectory
} from '../../test-support/run-command-factory.ts';

const versionedService = 'source/integration-tests/runtime/fixtures/resource-versions.test.ts';
const workerPool: IntegrationExecution = {
    assignmentPolicy: 'case-count-balanced',
    dispatchPolicy: 'dynamic-lease',
    hedging: { mode: 'off' },
    hostProcess: { kind: 'direct' },
    maxConcurrency: 1,
    maxWorkers: 2,
    processModel: 'worker-pool',
    scheduling: 'serial',
    workDistribution: { mode: 'case' },
    workerLifecycle: 'reuse'
};
const executions: readonly IntegrationExecution[] = [
    { processModel: 'supervised-process', scheduling: 'serial', maxConcurrency: 1 },
    workerPool,
    { ...workerPool, hostProcess: { kind: 'child', nodeArguments: [] } }
];

async function runVersionedService(execution: IntegrationExecution): Promise<RunResult> {
    return await orchestrator.run({
        config: defaultRunConfig({
            profiles: {
                integration: defaultIntegrationProfile({
                    execution,
                    files: { include: [ versionedService ], exclude: [] },
                    timeouts: { collectionMilliseconds: 30_000, softMilliseconds: 60_000, hardMilliseconds: 65_000 }
                })
            },
            reporters: [],
            runtimeStateDir: isolatedRunStateDirectory()
        }),
        cwd: process.cwd(),
        engine: { kind: 'default' },
        request: defaultRunRequest({
            profile: 'integration',
            paths: [ versionedService ],
            workers: execution.processModel === 'worker-pool' ? 2 : null
        })
    });
}

export const testNode = suite('Runner resource versions', [
    table({
        title: 'are reported once per resource under execution',
        cases: executions,
        caseTitle: executionTitle,
        async test(scope) {
            const { resourceVersions, runnerErrors } = await runVersionedService(scope.parameters);
            scope.assert.deepEqual(
                { resourceVersions, runnerErrors },
                {
                    resourceVersions: [ {
                        resource: 'versioned service',
                        components: [ { name: 'server', version: '1.2.3' }, { name: 'client', version: null } ]
                    } ],
                    runnerErrors: []
                }
            );
            return scope.assert.collect();
        }
    })
]);
