import path from 'node:path';
import { realpath } from 'node:fs/promises';
import type { ConfigLoader, ConfigLoadRequest } from '../config/config-loader.ts';
import {
    commandLineExitCodes,
    createCommandLineErrorResultFromUnknown,
    type HistoryCommands,
    type HistoryCommandRequest,
    type HistoryShowRequest,
    type CommandLineRunnerResult
} from './command-line-command.ts';
import { createHistory } from './history.ts';
import type { History } from './history-types.ts';
import { confirmHistoryClear } from './history-confirmation.ts';

type MaintenanceVerb = Exclude<keyof HistoryCommands, 'case' | 'show'>;

type HistoryOutput = Pick<CommandLineRunnerResult, 'fallbackDiagnostics' | 'stdoutLines'>;
type HistoryOperation = (
    history: History,
    request: HistoryCommandRequest,
    runtime: HistoryCommandRuntime
) => Promise<HistoryOutput>;
const operations: Readonly<Record<MaintenanceVerb, HistoryOperation>> = {
    async list(history) {
        const summaries = await history.list();
        return {
            fallbackDiagnostics: [],
            stdoutLines: [
                'ID\tSTARTED\tPROFILE\tFAMILY\tSTATUS\tDURATION (us)\tREPLAY',
                ...summaries.map(function summaryLine(value) {
                    return [
                        value.id,
                        value.startedAt,
                        value.profile,
                        value.testFamily,
                        value.status,
                        value.durationMicroseconds ?? '',
                        value.replay
                    ]
                        .join('\t');
                })
            ]
        };
    },
    async prune(history, request) {
        const result = await history.prune({ dryRun: request.dryRun });
        const action = request.dryRun ? 'Would remove' : 'Removed';
        const compaction = request.dryRun ? 'Would compact' : 'Compacted';
        return {
            fallbackDiagnostics: result.diagnostics,
            stdoutLines: [
                ...result.paths.map(function removalLine(value) {
                    return `${action} ${value}`;
                }),
                ...result.compactedRecords === 0
                    ? []
                    : [ `${compaction} ${result.compactedRecords} detailed records.` ],
                `${action} ${result.removedSummaries} summaries, ${result.removedCases} cases, ` +
                `${result.removedWorkEntries} work entries.`
            ]
        };
    },
    async compact(history) {
        const result = await history.compact();
        return {
            stdoutLines: [ `Compacted ${result.rebuiltRunCount} retained runs.` ],
            fallbackDiagnostics: result.diagnostics
        };
    },
    async clear(history, request, runtime) {
        if (!await runtime.confirm(request.yes)) {
            return { stdoutLines: [], fallbackDiagnostics: [] };
        }
        const result = await history.clear({ confirmed: true });
        return { stdoutLines: [ 'History cleared.' ], fallbackDiagnostics: result.diagnostics };
    }
};
async function executeHistoryCommand(
    loadConfig: ConfigLoader,
    verb: MaintenanceVerb,
    request: HistoryCommandRequest,
    runtime: HistoryCommandRuntime
): Promise<CommandLineRunnerResult> {
    const config = await loadConfig(request);
    const projectRoot = await runtime.canonical(request.cwd);
    const history = runtime.create({ projectRoot, config });
    const output = await operations[verb](history, request, runtime);
    return { exitCode: 0, runResult: null, ...output };
}
export type HistoryCommandRuntime = {
    readonly canonical: (path: string) => Promise<string>;
    readonly create: typeof createHistory;
    readonly confirm: typeof confirmHistoryClear;
};
async function resolveHistoryDirectory(
    loadConfig: ConfigLoader,
    request: ConfigLoadRequest,
    runtime: HistoryCommandRuntime
): Promise<string> {
    const config = await loadConfig(request);
    const projectRoot = await runtime.canonical(request.cwd);
    return path.resolve(projectRoot, config.runtimeStateDir);
}

async function showHistoryRun(
    loadConfig: ConfigLoader,
    request: HistoryShowRequest,
    runtime: HistoryCommandRuntime
): Promise<CommandLineRunnerResult> {
    const directory = await resolveHistoryDirectory(loadConfig, request, runtime);
    const { inspectRun } = await import('./run-inspection.ts');
    const inspection = await inspectRun({
        runtimeStateDir: directory,
        runId: request.runId
    });
    if (inspection.kind === 'unavailable') {
        return {
            exitCode: commandLineExitCodes.runnerError,
            fallbackDiagnostics: [ `Run ${request.runId} is unavailable.` ],
            stdoutLines: [],
            runResult: null
        };
    }
    const { renderRunInspection } = await import('./run-inspection-rendering.ts');
    return {
        exitCode: commandLineExitCodes.pass,
        fallbackDiagnostics: [],
        stdoutLines: renderRunInspection(inspection),
        runResult: null
    };
}

export function createHistoryCommandSet(loadConfig: ConfigLoader, runtime: HistoryCommandRuntime): HistoryCommands {
    function command(verb: MaintenanceVerb): HistoryCommands['list'] {
        return async function runHistoryCommand(request) {
            try {
                return await executeHistoryCommand(loadConfig, verb, request, runtime);
            } catch (error: unknown) {
                return createCommandLineErrorResultFromUnknown(error);
            }
        };
    }
    return {
        list: command('list'),
        prune: command('prune'),
        compact: command('compact'),
        clear: command('clear'),
        async case(request) {
            try {
                const directory = await resolveHistoryDirectory(loadConfig, request, runtime);
                const { showHistoryCases } = await import('./history-case-command.ts');
                return await showHistoryCases(directory, request);
            } catch (error: unknown) {
                return createCommandLineErrorResultFromUnknown(error);
            }
        },
        async show(request) {
            try {
                return await showHistoryRun(loadConfig, request, runtime);
            } catch (error: unknown) {
                return createCommandLineErrorResultFromUnknown(error);
            }
        }
    };
}

export function createHistoryCommands(loadConfig: ConfigLoader): HistoryCommands {
    return createHistoryCommandSet(loadConfig, {
        canonical: realpath,
        create: createHistory,
        confirm: confirmHistoryClear
    });
}
