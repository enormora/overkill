import type { HistoryShowRequest } from './history-types.ts';
import { commandLineExitCodes, type CommandLineRunnerResult } from './command-line-command.ts';
import { inspectHistoryPage } from './run-inspection-query.ts';

export async function showHistoryRun(
    directory: string,
    request: HistoryShowRequest,
    projectRoot: string
): Promise<CommandLineRunnerResult> {
    const query: unknown = Reflect.get(request, 'query');
    const { page, lines } = await inspectHistoryPage(directory, request.runId, query, projectRoot);
    if (page.kind === 'unavailable') {
        return {
            exitCode: commandLineExitCodes.runnerError,
            fallbackDiagnostics: [ `Run ${request.runId} is ${page.reason}.` ],
            stdoutLines: [],
            runResult: null
        };
    }
    return {
        exitCode: commandLineExitCodes.pass,
        fallbackDiagnostics: [],
        stdoutLines: lines,
        runResult: null
    };
}
