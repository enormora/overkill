import { commandLineExitCodes, type CommandLineRunnerResult, type HistoryShowRequest } from './command-line-command.ts';
import { inspectHistoryPage } from './run-inspection-query.ts';

export async function showHistoryRun(
    directory: string,
    request: HistoryShowRequest
): Promise<CommandLineRunnerResult> {
    const { page, lines } = await inspectHistoryPage(directory, request.runId, 'query' in request ? request.query : null);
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
