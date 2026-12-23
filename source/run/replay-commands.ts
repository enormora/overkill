import type { ConfigLoader, LoadedConfig } from '../config/config-loader.ts';
import { parseReplayArguments } from './replay-options.ts';
import { createReplayOperations } from './replay-operations.ts';
import type { ReplayOperations } from './replay-types.ts';
import { createDefaultDirectReporter } from './default-direct-reporter.ts';
import {
    createCommandLineErrorResultFromUnknown,
    readExitCodeFromRunResult,
    formatRunnerErrorDiagnostics,
    type CommandLineCommand,
    type CommandLineCommandContext
} from './command-line-command.ts';
import { RunResolutionError } from './run-errors.ts';
import type { RunOrchestratorDependencies } from './run-orchestrator-dependencies.ts';

export type ReplayCommands = {
    readonly replayRun: (
        context: CommandLineCommandContext,
        config?: LoadedConfig | null
    ) => ReturnType<CommandLineCommand>;
    readonly replayWitness: CommandLineCommand;
};
type ReplayDelivery = Pick<ReplayOperations, 'replayWithReporterDelivery' | 'replayWitnessWithReporterDelivery'>;
type ConfiguredReplayDelivery = {
    readonly operations: ReplayDelivery;
    readonly selectedConfig: LoadedConfig | null;
};

type ReplayKind = 'record' | 'witness';
type ReplayOperands = { readonly target: string; readonly profile: string; };
const witnessOperandCount = 2;
function operands(context: CommandLineCommandContext, kind: ReplayKind): ReplayOperands {
    const [ target, profile = '' ] = context.arguments;
    const expected = kind === 'record' ? 1 : witnessOperandCount;
    if (target === undefined || context.arguments.length !== expected) {
        throw new RunResolutionError(
            kind === 'record'
                ? 'Replay requires one retained run id.'
                : 'Witness replay requires a path and --profile.',
            { cause: null },
            'invalid-request'
        );
    }
    return { target, profile };
}
async function configuredReplay(
    context: CommandLineCommandContext,
    loaded: LoadedConfig
): Promise<Pick<Parameters<ReplayDelivery['replayWithReporterDelivery']>[0], 'config' | 'cwd'>> {
    return {
        config: { ...loaded, reporters: loaded.reporters ?? [ await createDefaultDirectReporter() ] },
        cwd: context.configPath === null ? context.cwd : loaded.storageProjectRoot ?? context.cwd
    };
}
async function deliverReplay(
    context: CommandLineCommandContext,
    kind: ReplayKind,
    loadConfig: ConfigLoader,
    replay: ConfiguredReplayDelivery
): ReturnType<CommandLineCommand> {
    const parsed = parseReplayArguments(context.arguments);
    const { target, profile } = operands({ ...context, arguments: parsed.operands }, kind);
    const { operations, selectedConfig } = replay;
    const loaded = selectedConfig ?? await loadConfig(context);
    const { config, cwd } = await configuredReplay(context, loaded);
    const input = { debug: parsed.debug, cwd: context.cwd, config, signal: null };
    const delivery = kind === 'record'
        ? await operations.replayWithReporterDelivery({
            ...input,
            cwd,
            runId: target,
            diagnosticVolume: parsed.diagnosticVolume
        })
        : await operations.replayWitnessWithReporterDelivery({
            ...input,
            path: target,
            profile,
            diagnosticVolume: parsed.diagnosticVolume ?? 'bounded'
        });
    return {
        exitCode: readExitCodeFromRunResult(delivery.result),
        fallbackDiagnostics: [
            ...formatRunnerErrorDiagnostics(delivery.undeliveredRunnerErrors),
            ...delivery.result.maintenanceDiagnostics
        ],
        runResult: delivery.result,
        stdoutLines: []
    };
}
export function createReplayCommands(loadConfig: ConfigLoader, operations: ReplayDelivery): ReplayCommands {
    async function execute(
        context: CommandLineCommandContext,
        kind: ReplayKind,
        selectedConfig: LoadedConfig | null
    ): ReturnType<CommandLineCommand> {
        try {
            return await deliverReplay(context, kind, loadConfig, { operations, selectedConfig });
        } catch (error: unknown) {
            return createCommandLineErrorResultFromUnknown(error);
        }
    }
    return {
        async replayRun(context, selectedConfig = null) {
            return await execute(context, 'record', selectedConfig);
        },
        async replayWitness(context) {
            return await execute(context, 'witness', null);
        }
    };
}

export function createReplayCommandsForRun(
    loadConfig: ConfigLoader,
    dependencies: RunOrchestratorDependencies
): ReplayCommands {
    return createReplayCommands(loadConfig, createReplayOperations(dependencies));
}
