import { createBenchmarkOrchestrator } from './benchmark-orchestrator.ts';
import {
    createCommandLineRunner,
    type CommandLineRunner,
    type CommandLineRunnerDependencies
} from './command-line-runner.ts';
import {
    createCurrentProcessRunInput,
    type CurrentProcessRunOrchestratorDependencies
} from './current-process-run-input.entry-point.ts';
import {
    createNodeRunOrchestratorDependencies,
    type NodeRunOrchestratorInput
} from './node-run-orchestrator-dependencies.entry-point.ts';
import { createRunOperations } from './run-operations.ts';
import { commandLineRunIsolation } from './command-line-run-isolation.ts';

type NodeCommandLineRunDiscovery = CurrentProcessRunOrchestratorDependencies['discoverRunFilesWithProjectRoot'];
type NodeCommandLineStartSupervisedChild = CurrentProcessRunOrchestratorDependencies['startSupervisedChild'];
type NodeCommandLineStartWorkerPoolHost = CurrentProcessRunOrchestratorDependencies['startWorkerPoolHost'];

type NodeCommandLineRunnerDependencies = {
    readonly discoverRunFilesWithProjectRoot: NodeCommandLineRunDiscovery;
    readonly loadConfig: CommandLineRunnerDependencies['loadConfig'];
    readonly loadRunEngineModule: CurrentProcessRunOrchestratorDependencies['loadRunEngineModule'];
    readonly loadRunTestModules: CurrentProcessRunOrchestratorDependencies['loadRunTestModules'];
    readonly startSupervisedChild: NodeCommandLineStartSupervisedChild;
    readonly startWorkerPoolHost: NodeCommandLineStartWorkerPoolHost;
};

export type NodeCommandLineRunnerOptions = {
    readonly defaultEngine: NodeRunOrchestratorInput['defaultEngine'];
};

export type NodeCommandLineRunnerInput = NodeCommandLineRunnerOptions & {
    readonly dependencies: NodeCommandLineRunnerDependencies;
};

const createDefaultReporter: CommandLineRunnerDependencies['createDefaultReporter'] = async function () {
    const { createDefaultDirectReporter } = await import('./default-direct-reporter.ts');
    return await createDefaultDirectReporter();
};

export function createNodeCommandLineRunner(input: NodeCommandLineRunnerInput): CommandLineRunner {
    const dependencies = createNodeRunOrchestratorDependencies(
        createCurrentProcessRunInput(input.defaultEngine, input.dependencies)
    );
    const orchestrator = {
        ...createRunOperations(dependencies, 'test', commandLineRunIsolation),
        bench: createBenchmarkOrchestrator(dependencies, commandLineRunIsolation)
    };
    const { loadConfig } = input.dependencies;

    return createCommandLineRunner({
        async loadReplayCommands() {
            const { createReplayCommandsForRun } = await import('./replay-commands.ts');
            return createReplayCommandsForRun(loadConfig, dependencies);
        },
        createDefaultReporter,
        async loadBaselineCommands() {
            const { createBaselineCommandsForOperations } = await import('./baseline-commands.ts');
            return createBaselineCommandsForOperations(
                { loadConfig, createDefaultReporter },
                createRunOperations(dependencies, 'baseline', commandLineRunIsolation)
            );
        },
        async loadBenchmarkCommands() {
            const { createBenchmarkCommands } = await import('./benchmark-commands.ts');
            return createBenchmarkCommands({ createDefaultReporter, loadConfig, orchestrator });
        },
        loadConfig,
        orchestrator
    });
}
