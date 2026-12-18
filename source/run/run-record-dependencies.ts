import path from 'node:path';
import { ulid } from 'ulid';
import { withRunnerInfrastructure } from '../execution-ownership.ts';
import { runtimeStatePath } from '../config/types.ts';
import { captureStoredRunOrigin } from './project-store.ts';
import type { RunRecordDependencies, RunRecordInput } from './run-record-input.ts';
import { resolveRunRecordPersistence } from './run-profile-facts.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';

export type RunRecordExecutionDependencies = Pick<
    RunOrchestratorDependencies,
    'createHistoryStorage' | 'maintainHistory' | 'node' | 'readRunVersions' | 'runtimeStateStore' | 'wallClock'
>;

export async function createRunRecordDependencies(
    input: RunRecordInput,
    dependencies: RunRecordExecutionDependencies
): Promise<RunRecordDependencies> {
    const persistence = resolveRunRecordPersistence(input.request, input.profile);
    const directory = path.resolve(input.projectRoot, runtimeStatePath(input.config.runtimeStateDir));
    const origin = await withRunnerInfrastructure(async function captureRunOrigin() {
        return await captureStoredRunOrigin(directory, input.projectRoot, input.config);
    });
    return {
        origin,
        detail: persistence.reasons.includes('history') ? 'compact' : 'detailed',
        async maintainHistory() {
            try {
                return await dependencies.maintainHistory({ projectRoot: input.projectRoot, config: input.config });
            } catch (error: unknown) {
                return [ `History maintenance failed: ${error instanceof Error ? error.message : String(error)}` ];
            }
        },
        history: dependencies.createHistoryStorage(
            directory,
            input.config.history
        ),
        createId() {
            return withRunnerInfrastructure(ulid);
        },
        node: dependencies.node,
        store: dependencies.runtimeStateStore,
        versions: await dependencies.readRunVersions(input.engine, dependencies.node.version),
        wallClock: dependencies.wallClock
    };
}
