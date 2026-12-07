import type { IsEqual } from 'type-fest';
import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import type { ProjectDefinedFamilyProfile } from '../../config/schema.ts';
import type { TestProfileConfig } from '../../config/types.ts';
import { type IsAssignable, isEqualTo } from '../../test-support/type-relations.ts';
import type { DefinedOutputRenderer, DefinedReporter } from '../engine/engine.entry-point.ts';
import {
    type commandLineExitCodes,
    type commandLineRunner,
    type createLazyNodeCommandLineRunner,
    type createNodeCommandLineRunner,
    type defineConfig,
    type CommandLineBaselineCommands,
    type CommandLineBenchmarkCommands,
    type CommandLineBenchmarkRunRequest,
    type ProfiledCommandLineBenchmarkRunRequest,
    type CommandLineBenchmarkListRequest,
    type CommandLineCommand,
    type CommandLineCommandContext,
    type CommandLineExitCode,
    type CommandLineListTestsRequest,
    type CommandLineRunnerResult,
    type CommandLineRunTestsRequest,
    type CommandLineWitnessReplayRequest,
    type NodeCommandLineRunnerOptions,
    type CommandLineRunner,
    type LoadedConfig,
    type Config,
    type ProjectIntegrationProfileConfig,
    type ProjectMicrotestProfileConfig,
    type ProjectPropertyProfileConfig,
    type ProjectProfileFiles,
    type ProjectProfileConfig,
    type ProjectProfilesConfig,
    type ProjectProcessBudgets,
    type ProjectBenchmarkProfileConfig,
    ConfigError
} from './command-line.entry-point.ts';
import type { RunRequest } from './run.entry-point.ts';

type CommandLineRunnerResultKeys = keyof CommandLineRunnerResult;
type CommandLineEngineLoader = () => Promise<NodeCommandLineRunnerOptions['defaultEngine']>;
type ExpectedCommandLineExitCode = typeof commandLineExitCodes[keyof typeof commandLineExitCodes];
type ProjectProfileFilePatterns = {
    readonly exclude?: readonly string[];
    readonly include: readonly [string, ...readonly string[]];
};
type ProjectProfileFileSets = {
    readonly sets: Readonly<
        Record<string, {
            readonly exclude?: readonly string[];
            readonly include: readonly [string, ...readonly string[]];
        }>
    >;
};

type OrdinaryProjectProfile = ProjectIntegrationProfileConfig | ProjectMicrotestProfileConfig;

declare const defineConfigUnderTest: typeof defineConfig;

export const testNode = suite('Command-line parsing and profile selection', [
    types.table({
        title: 'exposes an instantiated command-line runner',
        cases: [
            {
                title: 'types runner dependencies',
                assertions: [
                    types.equal<IsEqual<typeof commandLineRunner, CommandLineRunner>, true>(),
                    types.equal<
                        IsEqual<
                            typeof createNodeCommandLineRunner,
                            (options: NodeCommandLineRunnerOptions) => CommandLineRunner
                        >,
                        true
                    >(),
                    types.equal<
                        IsEqual<
                            typeof createLazyNodeCommandLineRunner,
                            (loadEngine: CommandLineEngineLoader) => CommandLineRunner
                        >,
                        true
                    >(),
                    types.equal<
                        IsEqual<
                            typeof commandLineRunner.runTests,
                            (request: CommandLineRunTestsRequest) => Promise<CommandLineRunnerResult>
                        >,
                        true
                    >(),
                    types.equal<
                        IsEqual<
                            typeof commandLineRunner.listTests,
                            (request: CommandLineListTestsRequest) => Promise<CommandLineRunnerResult>
                        >,
                        true
                    >(),
                    types.equal<IsEqual<typeof commandLineRunner.replayRun, CommandLineCommand>, true>()
                ]
            },
            {
                title: 'types runner command execution',
                assertions: [
                    types.equal<
                        IsEqual<
                            typeof commandLineRunner.replayWitness,
                            (request: CommandLineWitnessReplayRequest) => Promise<CommandLineRunnerResult>
                        >,
                        true
                    >(),
                    types.equal<IsEqual<typeof commandLineRunner.baseline, CommandLineBaselineCommands>, true>(),
                    types.equal<IsEqual<typeof commandLineRunner.bench, CommandLineBenchmarkCommands>, true>(),
                    types.equal<
                        IsEqual<
                            typeof commandLineRunner.bench.runBenchmarks,
                            (
                                request: CommandLineBenchmarkRunRequest | ProfiledCommandLineBenchmarkRunRequest
                            ) => Promise<CommandLineRunnerResult>
                        >,
                        true
                    >(),
                    types.equal<
                        IsEqual<
                            typeof commandLineRunner.bench.listBenchmarks,
                            (request: CommandLineBenchmarkListRequest) => Promise<CommandLineRunnerResult>
                        >,
                        true
                    >()
                ]
            }
        ]
    }),
    types.table({
        title: 'keeps command-line run input explicit',
        cases: [
            {
                title: 'types recording and profile input',
                assertions: [
                    types.equal<keyof CommandLineRunTestsRequest, 'configPath' | 'cwd' | 'runRequest'>(),
                    types.equal<CommandLineRunTestsRequest['configPath'], string | null>(),
                    types.equal<CommandLineRunTestsRequest['cwd'], string>(),
                    types.equal<IsEqual<CommandLineRunTestsRequest['runRequest'], RunRequest>, true>(),
                    types.equal<keyof CommandLineCommandContext, 'arguments' | 'configPath' | 'cwd'>()
                ]
            },
            {
                title: 'types selection and execution input',
                assertions: [
                    types.equal<IsEqual<CommandLineCommandContext['arguments'], readonly string[]>, true>(),
                    types.equal<CommandLineCommandContext['configPath'], string | null>(),
                    types.equal<CommandLineCommandContext['cwd'], string>(),
                    types.equal<keyof CommandLineListTestsRequest, 'configPath' | 'cwd' | 'listRequest'>(),
                    types.equal<
                        IsEqual<CommandLineListTestsRequest['listRequest'], {
                            readonly lastFailed: boolean;
                            readonly order: Exclude<RunRequest['order'], 'plan'>;
                            readonly paths: readonly string[];
                            readonly profile: string;
                            readonly seed: RunRequest['seed'];
                            readonly selection: RunRequest['selection'];
                            readonly shard: RunRequest['shard'];
                            readonly withLocations: boolean;
                            readonly withOrphans: boolean;
                        }>,
                        true
                    >()
                ]
            }
        ]
    }),
    test('exposes stable command-line results and exit codes', function (scope) {
        scope.assert(
            types.equal<CommandLineRunnerResultKeys, 'exitCode' | 'fallbackDiagnostics' | 'runResult' | 'stdoutLines'>()
        );
        scope.assert(types.equal<IsEqual<CommandLineExitCode, ExpectedCommandLineExitCode>, true>());
        scope.assert(types.equal<IsEqual<CommandLineRunnerResult['fallbackDiagnostics'], readonly string[]>, true>());
        scope.assert(types.equal<IsEqual<CommandLineRunnerResult['stdoutLines'], readonly string[]>, true>());
        return scope.assert.collect();
    }),
    test('requires benchmark run and list intent with nullable profile selection', function (scope) {
        scope.assert(types.equal<keyof CommandLineBenchmarkRunRequest, 'configPath' | 'cwd' | 'runRequest'>());
        scope.assert(types.equal<keyof CommandLineBenchmarkListRequest, 'configPath' | 'cwd' | 'listRequest'>());
        scope.assert(types.equal<CommandLineBenchmarkRunRequest['runRequest']['profile'], string | null>());
        scope.assert(types.equal<CommandLineBenchmarkListRequest['listRequest']['profile'], string | null>());
        scope.assert(types.equal<IsAssignable<CommandLineCommandContext, CommandLineBenchmarkRunRequest>, false>());
        return scope.assert.collect();
    }),
    test('exposes typed config helpers', function (scope) {
        scope.assert(types.acceptsCall, function () {
            return defineConfigUnderTest({ profiles: { unit: { testFamily: 'microtest' } } });
        });
        scope.assert(types.equal<IsEqual<Config['outputRenderer'], DefinedOutputRenderer | undefined>, true>());
        scope.assert(types.equal<IsEqual<LoadedConfig['outputRenderer'], DefinedOutputRenderer>, true>());
        scope.assert(
            types.equal<
                IsEqual<Config['reporters'], readonly [DefinedReporter, ...DefinedReporter[]] | undefined>,
                true
            >()
        );
        scope.assert(types.equal<IsEqual<LoadedConfig['reporters'], readonly DefinedReporter[] | null>, true>());
        scope.assert(types.equal<ProjectProcessBudgets['residentSetBytes'], number | null | undefined>());
        const inferredResult = isEqualTo<ConfigError>()(new ConfigError('Invalid config.'));
        scope.assert(types.equal<typeof inferredResult, true>());
        return scope.assert.collect();
    }),
    types.table({
        title: 'exposes typed runner profiles',
        cases: [
            {
                title: 'types profile definitions',
                assertions: [
                    types.equal<IsEqual<Config['profiles'], ProjectProfilesConfig | undefined>, true>(),
                    types.equal<IsEqual<ProjectProfilesConfig[string], ProjectProfileConfig>, true>(),
                    types.equal<
                        IsEqual<
                            Exclude<ProjectProfileConfig, ProjectPropertyProfileConfig>,
                            OrdinaryProjectProfile | ProjectBenchmarkProfileConfig | ProjectDefinedFamilyProfile
                        >,
                        true
                    >(),
                    types.equal<
                        IsEqual<
                            Extract<ProjectProfileConfig, { readonly testFamily: 'property'; }>,
                            ProjectPropertyProfileConfig
                        >,
                        true
                    >(),
                    types.equal<
                        [{
                            readonly execution: ProjectMicrotestProfileConfig['execution'];
                            readonly testFamily: 'microtest';
                        }] extends [ProjectProfileConfig] ? true : false,
                        true
                    >()
                ]
            },
            {
                title: 'types normalized profiles',
                assertions: [
                    types.equal<
                        [{
                            readonly files: ProjectProfileFiles;
                            readonly testFamily: 'integration';
                        }] extends [ProjectProfileConfig] ? true : false,
                        true
                    >(),
                    types.equal<IsEqual<ProjectProfilesConfig['backend-http'], ProjectProfileConfig>, true>(),
                    types.equal<
                        IsEqual<ProjectMicrotestProfileConfig['files'], ProjectProfileFiles | undefined>,
                        true
                    >(),
                    types.equal<TestProfileConfig['processUsage']['measure'], boolean>(),
                    types.notEqual<LoadedConfig['profiles']['backend-http']['files'], undefined>()
                ]
            }
        ]
    }),
    test('exposes typed profile file discovery', function (scope) {
        scope.assert(types.equal<IsAssignable<ProjectProfileFilePatterns, ProjectProfileFiles>, true>());
        scope.assert(types.equal<IsAssignable<ProjectProfileFileSets, ProjectProfileFiles>, true>());
        return scope.assert.collect();
    })
]);
