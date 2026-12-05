import { createBenchmarkOrchestrator } from './benchmark-orchestrator.ts';
import { createReplayOperations } from './replay-operations.ts';
import { createDirectEntrypointRunner, createRunOperations, type DirectEntrypointRunner } from './run-operations.ts';
import { freezeRunPolicy } from './freeze-run-policy.ts';
import { initializeRun } from './initialized-run.ts';
import { createExecutionSession } from './execution-session.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';
import type { RunOrchestrator } from './run-orchestrator-types.ts';
import { programmaticRunIsolation } from './programmatic-run-isolation.ts';

function createRunOrchestrator(dependencies: RunOrchestratorDependencies): RunOrchestrator {
    const baseline = createRunOperations(dependencies, 'baseline', programmaticRunIsolation);
    return {
        ...createReplayOperations(dependencies),
        createExecutionSession(options) {
            return createExecutionSession(options, dependencies);
        },
        ...createRunOperations(dependencies, 'test', programmaticRunIsolation),
        async freezePolicy(input) {
            return await freezeRunPolicy(input, dependencies);
        },
        async initialize(command) {
            return await initializeRun(command, dependencies);
        },
        baseline: {
            async apply(command, options) {
                const { createBaselineOperations } = await import('./baseline-operations.ts');
                return await createBaselineOperations(baseline).apply(
                    command,
                    options
                );
            },
            async bootstrap(command, options) {
                const { createBaselineOperations } = await import('./baseline-operations.ts');
                return await createBaselineOperations(baseline).bootstrap(
                    command,
                    options
                );
            },
            async diff(command, options) {
                const { createBaselineOperations } = await import('./baseline-operations.ts');
                return await createBaselineOperations(baseline).diff(
                    command,
                    options
                );
            },
            async list(command) {
                const { createBaselineOperations } = await import('./baseline-operations.ts');
                return await createBaselineOperations(baseline).list(command);
            },
            async update(command, options) {
                const { createBaselineOperations } = await import('./baseline-operations.ts');
                return await createBaselineOperations(baseline).update(
                    command,
                    options
                );
            }
        },
        bench: createBenchmarkOrchestrator(dependencies, programmaticRunIsolation)
    };
}

export type RunCoordinator = {
    readonly orchestrator: RunOrchestrator;
    readonly runDirectEntrypoint: DirectEntrypointRunner;
};

export function createRunCoordinator(dependencies: RunOrchestratorDependencies): RunCoordinator {
    return {
        orchestrator: createRunOrchestrator(dependencies),
        runDirectEntrypoint: createDirectEntrypointRunner(dependencies, programmaticRunIsolation)
    };
}
