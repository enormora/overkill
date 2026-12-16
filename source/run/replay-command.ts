import { realpath } from 'node:fs/promises';
import type { ConfigLoader, LoadedConfig } from '../config/config-loader.ts';
import { parseReplayDebugArguments } from './replay-debug-arguments.ts';
import { debugRequestArguments } from './run-debug.ts';
import {
    createCommandLineErrorResultFromUnknown,
    type CommandLineCommand
} from './command-line-command.ts';
import { listReplayCandidates } from './history-run-summaries.ts';
import type { HistoryRunSummary } from './history-types.ts';
import { RunResolutionError } from './run-errors.ts';
import { resolveStoredConfig } from './project-store.ts';

type ReplayCommandDependencies = {
    readonly loadConfig: ConfigLoader;
    readonly isTerminal: () => boolean;
    readonly pickRun: (runs: readonly HistoryRunSummary[]) => Promise<string | null>;
    readonly replayRecordedRun: (
        context: Parameters<CommandLineCommand>[0],
        selectedConfig: LoadedConfig | null
    ) => ReturnType<CommandLineCommand>;
};

function argumentError(message: string): RunResolutionError {
    return new RunResolutionError(message, undefined, 'invalid-request');
}

export const replayTerminal = {
    isTerminal() {
        return process.stdin.isTTY && process.stdout.isTTY && process.stderr.isTTY;
    },
    async pickRun(runs: readonly HistoryRunSummary[]): Promise<string | null> {
        const { pickReplayRun } = await import('./replay-terminal.ts');
        return await pickReplayRun(runs);
    }
};

async function selectRun(
    dependencies: ReplayCommandDependencies,
    context: Parameters<CommandLineCommand>[0]
): Promise<{ readonly id: string | null; readonly config: LoadedConfig; }> {
    if (!dependencies.isTerminal()) {
        throw argumentError(
            'Replay without a run id requires a terminal. Use overkill history list, then overkill replay <run-id>.'
        );
    }
    const loaded = await dependencies.loadConfig(context);
    const projectRoot = await realpath(context.cwd);
    const config = await resolveStoredConfig(projectRoot, loaded, 'read');
    const runs = await listReplayCandidates({ projectRoot, config });
    if (runs.length === 0) {
        throw argumentError('No replayable retained records. Use overkill history list.');
    }
    return { id: await dependencies.pickRun(runs), config };
}

async function executeReplay(
    dependencies: ReplayCommandDependencies,
    context: Parameters<CommandLineCommand>[0]
): ReturnType<CommandLineCommand> {
    const parsed = parseReplayDebugArguments(context.arguments);
    if (parsed.operands.length > 1) {
        throw argumentError('Replay accepts at most one run id.');
    }
    if (parsed.operands.length === 1) {
        return await dependencies.replayRecordedRun(context, null);
    }
    const { id, config } = await selectRun(dependencies, context);
    return id === null
        ? { exitCode: 0, runResult: null, stdoutLines: [], fallbackDiagnostics: [] }
        : await dependencies.replayRecordedRun({
            ...context,
            arguments: [ id, ...debugRequestArguments(parsed.debug) ]
        }, config);
}

export function createReplayCommand(dependencies: ReplayCommandDependencies): CommandLineCommand {
    return async function replay(context) {
        try {
            return await executeReplay(dependencies, context);
        } catch (error: unknown) {
            return createCommandLineErrorResultFromUnknown(error);
        }
    };
}
