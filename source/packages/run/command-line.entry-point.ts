import type { CommandLineRunner } from '../../run/command-line-runner.ts';
import type { NodeCommandLineRunnerOptions } from '../../run/node-command-line-runner.entry-point.ts';
import { createCommandLineCommandNamespace } from '../../run/command-line-native-loaders.entry-point.ts';
import { loadConfig } from './config.entry-point.ts';

export {
    commandLineExitCodes
} from '../../run/command-line-command.ts';
export {
    defineConfig,
    normalizeConfig,
    loadConfig,
    ConfigError
} from './config.entry-point.ts';

const commandLoaders = {
    async loadReplayCommands() {
        const { createReplayCommands } = await import('../../run/replay-commands.ts');
        const { orchestrator } = await import('../../run/run-orchestrator.entry-point.ts');
        return createReplayCommands(loadConfig, orchestrator);
    },
    loadConfig,
    async loadBaselineCommands() {
        const { createBaselineCommands } = await import('../../run/baseline-commands.ts');
        const { orchestrator } = await import('../../run/run-orchestrator.entry-point.ts');
        const { createDefaultDirectReporter } = await import('../../run/default-direct-reporter.ts');
        return createBaselineCommands({ loadConfig, createDefaultReporter: createDefaultDirectReporter, orchestrator });
    },
    async loadBenchmarkCommands() {
        const { createBenchmarkCommands } = await import('../../run/benchmark-commands.ts');

        const [ reporterModule, orchestratorModule ] = await Promise.all([
            import('../../run/default-direct-reporter.ts'),
            import('../../run/run-orchestrator.entry-point.ts')
        ]);

        return createBenchmarkCommands({
            createDefaultReporter: reporterModule.createDefaultDirectReporter,
            loadConfig,
            orchestrator: orchestratorModule.orchestrator
        });
    }
};

export function createNodeCommandLineRunner(options: NodeCommandLineRunnerOptions): CommandLineRunner {
    const nodeCommandNamespace = createCommandLineCommandNamespace(commandLoaders);
    let runner: Promise<CommandLineRunner> | null = null;
    const loadRunner = async function loadNodeCommandLineRunner(): Promise<CommandLineRunner> {
        if (runner === null) {
            runner = (async function createRunner() {
                const [
                    runnerModule,
                    runDependencies,
                    childProcessStarters
                ] = await Promise.all([
                    import('../../run/node-command-line-runner.entry-point.ts'),
                    import('../../run/node-run-dependencies.entry-point.ts'),
                    import('../../run/node-child-process-starters.ts')
                ]);

                return runnerModule.createNodeCommandLineRunner({
                    defaultEngine: options.defaultEngine,
                    dependencies: {
                        discoverRunFilesWithProjectRoot: runDependencies.runDiscovery.discoverRunFilesWithProjectRoot,
                        loadRunEngineModule: runDependencies.loadRunEngineModule,
                        loadRunTestModules: runDependencies.loadRunTestModules,
                        loadConfig,
                        startSupervisedChild: childProcessStarters.startSupervisedChild,
                        startWorkerPoolHost: childProcessStarters.startWorkerPoolHost
                    }
                });
            })();
        }

        return await runner;
    };

    return {
        mergeResults: nodeCommandNamespace.mergeResults,
        corpus: nodeCommandNamespace.corpus,
        history: nodeCommandNamespace.history,
        baseline: nodeCommandNamespace.baseline,
        bench: {
            async calibrate(request) {
                const loadedRunner = await loadRunner();
                return await loadedRunner.bench.calibrate(request);
            },
            baseline: nodeCommandNamespace.bench.baseline,
            async listBenchmarks(request) {
                const loadedRunner = await loadRunner();
                return await loadedRunner.bench.listBenchmarks(request);
            },
            async runBenchmarks(request) {
                const loadedRunner = await loadRunner();
                return await loadedRunner.bench.runBenchmarks(request);
            }
        },
        async listTests(request) {
            const loadedRunner = await loadRunner();

            return await loadedRunner.listTests(request);
        },
        replayRun: nodeCommandNamespace.replayRun,
        async replayWitness(request) {
            const loadedRunner = await loadRunner();
            return await loadedRunner.replayWitness(request);
        },
        async runTests(request) {
            const loadedRunner = await loadRunner();

            return await loadedRunner.runTests(request);
        }
    };
}

export async function openCommandLineRunner(cwd: string, lifetime: DisposableStack): Promise<CommandLineRunner> {
    if (import.meta.url.endsWith('.js')) {
        const { loadPackagedCommandLineRunner } = await import('../../run/packaged-command-line-runtime.ts');
        const runner = await loadPackagedCommandLineRunner(cwd, lifetime);
        if (runner !== null) {
            return runner;
        }
    }
    const { defaultEngine } = await import('../../engine/standard-engine.ts');
    return createNodeCommandLineRunner({ defaultEngine });
}

async function loadDefaultRunner(): Promise<CommandLineRunner> {
    const [
        dependenciesModule,
        runnerModule,
        childProcessStarters,
        defaultEngineModule
    ] = await Promise.all([
        import('../../run/node-run-dependencies.entry-point.ts'),
        import('../../run/node-command-line-runner.entry-point.ts'),
        import('../../run/node-child-process-starters.ts'),
        import('../../run/default-run-engine.ts')
    ]);

    return runnerModule.createNodeCommandLineRunner({
        defaultEngine: defaultEngineModule.defaultRunEngine,
        dependencies: {
            discoverRunFilesWithProjectRoot: dependenciesModule.runDiscovery.discoverRunFilesWithProjectRoot,
            loadRunEngineModule: dependenciesModule.loadRunEngineModule,
            loadRunTestModules: dependenciesModule.loadRunTestModules,
            loadConfig,
            startSupervisedChild: childProcessStarters.startSupervisedChild,
            startWorkerPoolHost: childProcessStarters.startWorkerPoolHost
        }
    });
}

const commandNamespace = createCommandLineCommandNamespace(commandLoaders);

export const commandLineRunner: CommandLineRunner = {
    mergeResults: commandNamespace.mergeResults,
    corpus: commandNamespace.corpus,
    history: commandNamespace.history,
    baseline: commandNamespace.baseline,
    bench: commandNamespace.bench,
    replayRun: commandNamespace.replayRun,
    async replayWitness(request) {
        const runner = await loadDefaultRunner();
        return await runner.replayWitness(request);
    },
    async listTests(request) {
        const runner = await loadDefaultRunner();

        return await runner.listTests(request);
    },
    async runTests(request) {
        const runner = await loadDefaultRunner();

        return await runner.runTests(request);
    }
};

export type {
    HistoryCommands,
    HistoryCommandRequest,
    HistoryCaseRequest,
    HistoryCompareRequest,
    HistoryShowRequest,
    CommandLineBaselineCommands,
    CommandLineBenchmarkCommands,
    CommandLineBenchmarkBaselineCommands,
    CommandLineBenchmarkBaselineListRequest,
    CommandLineBenchmarkBaselineRequest,
    BenchmarkRunRequest,
    CommandLineBenchmarkRunRequest,
    ProfiledCommandLineBenchmarkRunRequest,
    CommandLineBenchmarkListRequest,
    CommandLineCommand,
    CommandLineCommandContext,
    CommandLineExitCode,
    CommandLineListTestsRequest,
    CommandLineRunnerResult,
    CommandLineRunTestsRequest
} from '../../run/command-line-command.ts';
export type {
    CommandLineRunner,
    CommandLineRunnerDependencies
} from '../../run/command-line-runner.ts';
export type {
    NodeCommandLineRunnerOptions
} from '../../run/node-command-line-runner.entry-point.ts';
export type {
    Config,
    ProjectIntegrationExecution,
    ProjectIntegrationProfileConfig,
    ProjectMeasuredProcessUsage,
    ProjectMicrotestExecution,
    ProjectMicrotestProfileConfig,
    ProjectPropertyProfileConfig,
    ProjectProfileFiles,
    ProjectProfileConfig,
    ProjectProfilesConfig,
    ProjectProcessBudgets,
    ProjectProcessUsageConfig,
    ProjectTimingProfilePolicy,
    ProjectTimeoutConfig,
    ProjectUnmeasuredProcessUsage
} from '../../config/config.ts';
export type {
    LoadedConfig,
    ConfigLoader,
    ConfigLoaderDependencies,
    ConfigLoadRequest
} from '../../config/config-loader.ts';

export type {
    NormalizedConfig,
    ProfileConfig,
    BenchmarkProfileConfig,
    TestProfileConfig
} from '../../config/types.ts';

export type { ProjectBenchmarkProfileConfig } from '../../config/schema.ts';

export type { CommandLineWitnessReplayRequest } from '../../run/witness-replay-request.ts';

export type {
    CommandLineBaselineRequest,
    CommandLineBaselineListRequest
} from '../../run/command-line-command.ts';

export type {
    FamilySettingsOf,
    ProjectFamilyProfileConfig,
    CommonFamilyProfileConfig
} from '../../config/profile-config.ts';
export type { DefinedFamilyProfile } from '../../config/types.ts';
