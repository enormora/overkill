import { suite, table } from '@overkill-dev/test';
import type { IntegrationExecution } from '../../config/types.ts';
import { leaksNotChecked, type RunResult } from '../../engine/run-result.ts';
import { orchestrator } from '../../run/run-orchestrator.entry-point.ts';
import { executionTitle } from '../../test-support/execution-profile-title.ts';
import {
    defaultIntegrationProfile,
    defaultRunConfig,
    defaultRunRequest,
    isolatedRunStateDirectory
} from '../../test-support/run-command-factory.ts';

const worker: IntegrationExecution = {
    assignmentPolicy: 'case-count-balanced',
    dispatchPolicy: 'dynamic-lease',
    hedging: { mode: 'off' },
    hostProcess: { kind: 'direct' },
    maxConcurrency: 1,
    maxWorkers: 1,
    processModel: 'worker-pool',
    scheduling: 'serial',
    workDistribution: { mode: 'case' },
    workerLifecycle: 'reuse'
};
const executions: readonly IntegrationExecution[] = [
    { processModel: 'supervised-process', scheduling: 'serial', maxConcurrency: 1 },
    worker,
    { ...worker, hostProcess: { kind: 'child', nodeArguments: [] } }
];
async function leakDiagnosticsOf(path: string, execution: IntegrationExecution): Promise<RunResult['leakDiagnostics']> {
    const { leakDiagnostics } = await orchestrator.run({
        config: defaultRunConfig({
            profiles: {
                integration: defaultIntegrationProfile({ execution, files: { include: [ path ], exclude: [] } })
            },
            reporters: [],
            runtimeStateDir: isolatedRunStateDirectory()
        }),
        cwd: process.cwd(),
        engine: { kind: 'default' },
        request: defaultRunRequest({
            profile: 'integration',
            paths: [ path ],
            workers: execution.processModel === 'worker-pool' ? 1 : null
        })
    });
    return leakDiagnostics;
}

export const testNode = suite('Runner leak diagnostics', [
    table({
        title: 'are observed under execution',
        cases: executions,
        caseTitle: executionTitle,
        async test(scope) {
            const path = 'source/integration-tests/runtime/fixtures/passing.test.ts';
            scope.assert.deepEqual(await leakDiagnosticsOf(path, scope.parameters), {
                activeResources: { kind: 'observed' },
                promises: { kind: 'observed' }
            });
            return scope.assert.collect();
        }
    }),
    table({
        title: 'are unavailable after a crash under execution',
        cases: executions,
        caseTitle: executionTitle,
        async test(scope) {
            const path = 'source/integration-tests/runtime/fixtures/worker-pool-crash.test.ts';
            scope.assert.deepEqual(
                await leakDiagnosticsOf(path, scope.parameters),
                leaksNotChecked(
                    'The process that ran the tests ended before it reported its leak checks.'
                )
            );
            return scope.assert.collect();
        }
    })
]);
