import type { RunResult } from '../engine/run-result.ts';
import type { LoadedConfig } from '../config/config-loader.ts';
import type { BenchmarkInvocationOptions, ConfiguredRunCommand, RunCommand } from './run-types.ts';
import { selectTestProfile } from './test-profile.ts';
import {
    createCommandLineConfig,
    createCommandLineListConfig,
    type CommandLineConfigDependencies
} from './command-line-config.ts';
import type { RunOrchestrator } from './run-orchestrator-types.ts';
import {
    commandLineExitCodes,
    formatRunnerErrorDiagnostics,
    readExitCodeFromRunResult,
    type CommandLineListTestsRequest,
    type CommandLineRunTestsRequest,
    type CommandLineExitCode,
    type CommandLineRunnerResult
} from './command-line-command.ts';
import { renderResolvedRunList } from './run-list-renderer.ts';
import type { RunInvocationTimingOptions } from './run-timing-collection.ts';

export type CommandLineExecutionDependencies = CommandLineConfigDependencies & {
    readonly orchestrator: {
        readonly resolve: (
            command: ConfiguredRunCommand | RunCommand,
            options: RunInvocationTimingOptions
        ) => ReturnType<RunOrchestrator['resolve']>;
        readonly runWithReporterDelivery: (
            command: ConfiguredRunCommand | RunCommand,
            options: BenchmarkInvocationOptions
        ) => ReturnType<RunOrchestrator['runWithReporterDelivery']>;
    };
};

export function assertOrdinaryCommandProfile(profileName: string, config: LoadedConfig): void {
    if (config.profiles[profileName]?.testFamily === 'benchmark') {
        selectTestProfile(profileName, config);
    }
}

async function createCommandFromRequest(
    request: CommandLineRunTestsRequest,
    loadedConfig: LoadedConfig,
    dependencies: CommandLineExecutionDependencies
): Promise<RunCommand> {
    return {
        config: await createCommandLineConfig(loadedConfig, request, dependencies),
        cwd: request.cwd,
        engine: { kind: 'default' },
        request: {
            ...request.runRequest,
            capabilityRestrictions: { mode: 'enabled' }
        }
    };
}

function createCommandFromListRequest(
    request: CommandLineListTestsRequest,
    loadedConfig: LoadedConfig
): RunCommand {
    return {
        config: createCommandLineListConfig(loadedConfig, request.listRequest.profile),
        cwd: request.cwd,
        engine: { kind: 'default' },
        request: {
            baselineUpdateMode: 'none',
            capabilityRestrictions: { mode: 'enabled' },
            capture: 'buffered',
            coverage: false,
            record: false,
            recordForMerge: false,
            lastFailed: request.listRequest.lastFailed,
            debug: {
                mode: 'off',
                selectors: []
            },
            diagnosticVolume: 'bounded',
            execution: { mode: 'profile-default' },
            measureProcessUsage: null,
            order: request.listRequest.order,
            paths: request.listRequest.paths,
            profile: request.listRequest.profile,
            processBudgetOverrides: null,
            processUsageSamplingIntervalMilliseconds: null,
            seed: request.listRequest.seed,
            selection: request.listRequest.selection,
            shard: request.listRequest.shard,
            timingCollection: 'profile-default',
            verbose: false,
            workers: null
        }
    };
}

async function readBaselineWarnings(result: RunResult): Promise<readonly string[]> {
    const present = result.artifacts.some(function baselineReport(artifact) {
        return artifact.payload.kind === 'runtime-attachment' &&
            artifact.payload.mediaType === 'application/vnd.overkill.baselines+json';
    });
    if (!present) {
        return [];
    }
    const { readOrdinaryBaselineReport } = await import('./baseline-report.ts');
    return readOrdinaryBaselineReport(result)?.warnings.map(function warning(message) {
        return `Warning: ${message}`;
    }) ?? [];
}

function runRequestExitCode(request: RunCommand['request'], result: RunResult): CommandLineExitCode {
    const code = readExitCodeFromRunResult(result);
    return request.lastFailed && code === commandLineExitCodes.noTestsCollected ? commandLineExitCodes.pass : code;
}

function configuredCommand(command: RunCommand, loaded: LoadedConfig): ConfiguredRunCommand | RunCommand {
    if (loaded.configPath === null) {
        return command;
    }
    return {
        kind: 'configured',
        command,
        source: {
            kind: 'config-file',
            request: { cwd: command.cwd, configPath: loaded.configPath },
            resolvedPath: loaded.configPath
        }
    };
}

export async function runTestsWithLoadedConfig(
    request: CommandLineRunTestsRequest,
    dependencies: CommandLineExecutionDependencies,
    loadedConfig: LoadedConfig,
    options: BenchmarkInvocationOptions
): Promise<CommandLineRunnerResult> {
    const command = await createCommandFromRequest(request, loadedConfig, dependencies);
    const runResult = await dependencies.orchestrator.runWithReporterDelivery(
        configuredCommand(command, loadedConfig),
        options
    );

    return {
        exitCode: runRequestExitCode(command.request, runResult.result),
        fallbackDiagnostics: [
            ...formatRunnerErrorDiagnostics(runResult.undeliveredRunnerErrors),
            ...runResult.result.maintenanceDiagnostics,
            ...await readBaselineWarnings(runResult.result)
        ],
        runResult: runResult.result,
        stdoutLines: []
    };
}

export async function listTestsWithLoadedConfig(
    request: CommandLineListTestsRequest,
    dependencies: CommandLineExecutionDependencies,
    loadedConfig: LoadedConfig
): Promise<CommandLineRunnerResult> {
    const command = createCommandFromListRequest(request, loadedConfig);
    const resolvedRun = await dependencies.orchestrator.resolve(configuredCommand(command, loadedConfig), {
        timing: null
    });

    if (resolvedRun.collectionRunnerErrors.length > 0) {
        return {
            exitCode: commandLineExitCodes.runnerError,
            fallbackDiagnostics: formatRunnerErrorDiagnostics(resolvedRun.collectionRunnerErrors),
            runResult: null,
            stdoutLines: []
        };
    }

    return {
        exitCode: commandLineExitCodes.pass,
        fallbackDiagnostics: [],
        runResult: null,
        stdoutLines: renderResolvedRunList(resolvedRun, {
            withLocations: request.listRequest.withLocations,
            withOrphans: request.listRequest.withOrphans
        })
    };
}
