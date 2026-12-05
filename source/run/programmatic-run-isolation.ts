import { createRunIsolation } from './run-isolated-process.ts';
import { createRunOperations, type RunOperations } from './run-operations.ts';
import type { RunInvocation } from './run-input-resolution.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';
import { createSupervisedResolvedRun, createSupervisedRunResult } from './run-supervised-process.ts';

export const programmaticRunIsolation = createRunIsolation({
    createSupervisedResolvedRun,
    createSupervisedRunResult
});

export const { resolve: createIsolatedResolvedRun, run: runIsolatedProcessCommand } = programmaticRunIsolation;

export function createProgrammaticRunOperations(
    dependencies: RunOrchestratorDependencies,
    namespace: RunInvocation['namespace']
): RunOperations {
    return createRunOperations(dependencies, namespace, programmaticRunIsolation);
}
