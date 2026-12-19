import { realpath } from 'node:fs/promises';
import type { ConfigLoader, ConfigLoadRequest, LoadedConfig } from '../config/config-loader.ts';
import {
    createCommandLineErrorResultFromUnknown,
    type HistoryCommands,
    type CommandLineRunnerResult
} from './command-line-command.ts';
import { createHistory } from './history.ts';
import { confirmHistoryClear } from './history-confirmation.ts';
import { parseHistoryScope, type HistoryScope, type ResolvedHistoryScope, type History } from './history-types.ts';
import { resolveStoredCheckout, resolveStoreProjectRoot, resolveStoredConfig } from './project-store.ts';

type MaintenanceVerb = Exclude<keyof HistoryCommands, 'case' | 'compare' | 'show'>;

type HistoryOutput = Pick<CommandLineRunnerResult, 'fallbackDiagnostics' | 'stdoutLines'>;
type HistoryOperation = (
    history: History,
    request: Parameters<HistoryCommands['list']>[0],
    runtime: HistoryCommandRuntime
) => Promise<HistoryOutput>;
const operations: Readonly<Record<MaintenanceVerb, HistoryOperation>> = {
    async list(history, request) {
        const summaries = await history.list(parseHistoryScope(request.scope));
        return {
            fallbackDiagnostics: [],
            stdoutLines: [
                'ID\tSTARTED\tPROFILE\tFAMILY\tSTATUS\tDURATION (us)\tREPLAY\tCHECKOUT',
                ...summaries.map(function summaryLine(value) {
                    return [
                        value.id,
                        value.startedAt,
                        value.profile,
                        value.testFamily,
                        value.status,
                        value.durationMicroseconds ?? '',
                        value.replay,
                        value
                            .origins
                            .map(function identifyCheckout(origin) {
                                return origin.checkout;
                            })
                            .join(',')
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
    request: Parameters<HistoryCommands['list']>[0],
    runtime: HistoryCommandRuntime
): Promise<CommandLineRunnerResult> {
    if (verb === 'list') {
        parseHistoryScope(request.scope);
    }
    const loaded = await loadConfig(request);
    const projectRoot = await runtime.canonical(request.cwd);
    const history = runtime.create({ projectRoot, config: loaded });
    const output = await operations[verb](history, request, runtime);
    return { exitCode: 0, runResult: null, ...output };
}
export type HistoryCommandRuntime = {
    readonly canonical: (path: string) => Promise<string>;
    readonly create: typeof createHistory;
    readonly confirm: typeof confirmHistoryClear;
};
async function resolveHistoryProject(
    loadConfig: ConfigLoader,
    request: ConfigLoadRequest,
    runtime: HistoryCommandRuntime
): Promise<{ readonly directory: string; readonly projectRoot: string; readonly config: LoadedConfig; }> {
    const loaded = await loadConfig(request);
    const projectRoot = await runtime.canonical(request.cwd);
    const config = await resolveStoredConfig(projectRoot, loaded, 'read');
    return {
        directory: config.runtimeStateDir,
        projectRoot: await resolveStoreProjectRoot(projectRoot, config),
        config
    };
}

async function resolveInspectionScope(
    scope: HistoryScope,
    project: Awaited<ReturnType<typeof resolveHistoryProject>>
): Promise<ResolvedHistoryScope> {
    const { directory, projectRoot, config } = project;
    return scope === 'project'
        ? { kind: 'project' }
        : { kind: 'checkout', checkout: await resolveStoredCheckout(directory, projectRoot, config) };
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
                const scope = parseHistoryScope(request.scope);
                const project = await resolveHistoryProject(loadConfig, request, runtime);
                const { showHistoryCases } = await import('./history-case-command.ts');
                const selection = await resolveInspectionScope(scope, project);
                return await showHistoryCases(project.directory, request, selection);
            } catch (error: unknown) {
                return createCommandLineErrorResultFromUnknown(error);
            }
        },
        async compare(request) {
            try {
                const { directory } = await resolveHistoryProject(loadConfig, request, runtime);
                const { compareHistoryRuns } = await import('./history-compare-command.ts');
                return await compareHistoryRuns(directory, request);
            } catch (error: unknown) {
                return createCommandLineErrorResultFromUnknown(error);
            }
        },
        async show(request) {
            try {
                const { directory, projectRoot } = await resolveHistoryProject(loadConfig, request, runtime);
                const { showHistoryRun } = await import('./history-run-commands.ts');
                return await showHistoryRun(directory, request, projectRoot);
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
