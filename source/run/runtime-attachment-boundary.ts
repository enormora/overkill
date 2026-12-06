import { withRunnerInfrastructure } from '../execution-ownership.ts';
import type { RunResult } from './run-engine-primitives.ts';
import { currentExecutionSession } from './execution-session-context.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';
import type { ResolvedRun } from './run-types.ts';
import { currentAttachmentCoordinator, type AttachmentCoordinator } from './attachment-coordinator-context.ts';
import { runHasAttachmentScopes } from './run-diagnostics.ts';
import type { RunRecordSession } from './run-record.ts';

import { createStoredRunValue } from './supervised-run-state.ts';

export type RunAttachmentRecord = RunRecordSession | null;
export type ProfileRunStorage = {
    readonly dependencies: RunOrchestratorDependencies;
    readonly record: RunAttachmentRecord;
};
const propertyAttachments = createStoredRunValue<Promise<typeof import('./attachment-run.ts')> | null>(null);

export async function preparePropertyAttachments(): Promise<void> {
    const loaded = propertyAttachments.read() ?? withRunnerInfrastructure(async function load() {
        return await import('./attachment-run.ts');
    });
    propertyAttachments.write(loaded);
    await loaded;
}

export const activeRuntimeAttachments: () => AttachmentCoordinator | null = currentAttachmentCoordinator;
export async function executeWithRuntimeAttachments(
    resolved: ResolvedRun,
    dependencies: RunOrchestratorDependencies,
    run: () => Promise<RunResult>,
    record: RunAttachmentRecord
): Promise<RunResult> {
    if (
        currentExecutionSession() !== null ||
        resolved.facts.execution.testFamily !== 'property' && !runHasAttachmentScopes(resolved)
    ) {
        return await run();
    }
    const loaded = propertyAttachments.read();
    const isPropertyTestFamily = resolved.facts.execution.testFamily === 'property';
    const { executeWithAttachments } = isPropertyTestFamily && loaded !== null
        ? await loaded
        : await withRunnerInfrastructure(async function load() {
            return await import('./attachment-run.ts');
        });
    return await executeWithAttachments(resolved, dependencies, run, record);
}

export async function executeWithProfileAttachments(
    resolved: ResolvedRun,
    dependencies: RunOrchestratorDependencies,
    run: () => Promise<RunResult>,
    record: RunAttachmentRecord
): Promise<RunResult> {
    const { executeWithAttachmentStorage } = await withRunnerInfrastructure(async function load() {
        return await import('./attachment-run.ts');
    });
    return await executeWithAttachmentStorage(resolved, dependencies, run, record);
}
