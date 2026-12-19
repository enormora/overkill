import { withRunnerInfrastructure } from '../execution-ownership.ts';
import { createExecute } from '../engine/execution.ts';
import { createNodeFileStore } from '../file-store.ts';
import { createNodeStorageAdmission } from './storage-admission.ts';
import { createNodeHistoryStorage } from './node-history-storage.ts';
import { createWorkerPoolWithHostProcess } from './node-worker-pool-factory.ts';
import { createNodeProcessUsageTracker } from './process-usage.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';
import { runRecordVersions } from './run-record-versions.ts';
import { resolveStoredCheckout, resolveStoredConfig } from './project-store.ts';

type NodeExecutionCallbacks = Pick<
    RunOrchestratorDependencies,
    'reporterDispatcher' | 'startWorkerPoolHost' | 'wallClock'
>;
type NodeExecutionInput = NodeExecutionCallbacks & {
    readonly readEnvironment: RunOrchestratorDependencies['runtimeCapabilityPolicy']['readEnvironment'];
};
type RuntimeStateDependencies = Pick<
    RunOrchestratorDependencies,
    'createHistoryStorage' |
    'maintainHistory' |
    'readRunVersions' |
    'resolveStoredCheckout' |
    'resolveStoredConfig' |
    'runtimeStateStore'
>;
type ExecutionDependencies = Pick<
    RunOrchestratorDependencies,
    'createExecution' | 'createProcessUsageTracker' | 'createWorkerPool' | 'execute'
>;
type NodeExecutionDependencies = ExecutionDependencies & RuntimeStateDependencies;

function readActiveResourceTypes(): readonly string[] {
    return process.getActiveResourcesInfo();
}

export function createNodeExecutionDependencies(input: NodeExecutionInput): NodeExecutionDependencies {
    function createExecution(
        reporterDispatcher: NodeExecutionInput['reporterDispatcher']
    ): ReturnType<RunOrchestratorDependencies['createExecution']> {
        return createExecute({
            benchmarkEnvironment: null,
            asyncLeakDiagnostics: 'enabled',
            readActiveResourceTypes,
            reporterDispatcher,
            wallClock: input.wallClock
        });
    }
    const files = createNodeFileStore();
    return {
        createExecution,
        resolveStoredCheckout,
        resolveStoredConfig,
        createHistoryStorage: createNodeHistoryStorage,
        readRunVersions: runRecordVersions,
        async maintainHistory(options) {
            return await withRunnerInfrastructure(async function maintain() {
                const { maintainHistory } = await import('./history-maintenance.ts');
                return await maintainHistory(options, performance.now.bind(performance));
            });
        },
        createProcessUsageTracker(options) {
            return createNodeProcessUsageTracker(input.wallClock, options);
        },
        createWorkerPool(options) {
            return createWorkerPoolWithHostProcess(
                options,
                input.readEnvironment(),
                input.startWorkerPoolHost,
                input.wallClock
            );
        },
        execute: createExecution(input.reporterDispatcher),
        runtimeStateStore: {
            read: files.read,
            async write(file, content, scope) {
                if (scope === undefined) {
                    await files.write(file, content);
                    return;
                }
                const store = createNodeStorageAdmission(scope.directory, scope.policy, scope.run);
                await (scope.required ? store.writeRequired : store.write)(file, content);
            }
        }
    };
}
