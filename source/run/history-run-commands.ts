import { commandLineExitCodes, type CommandLineRunnerResult, type HistoryShowRequest } from './command-line-command.ts';
import { inspectRun } from './run-inspection.ts';
import { renderRunInspection } from './run-inspection-rendering.ts';

export async function showHistoryRun(
    directory: string,
    request: Pick<HistoryShowRequest, 'runId'>
): Promise<CommandLineRunnerResult> {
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
    return {
        exitCode: commandLineExitCodes.pass,
        fallbackDiagnostics: [],
        stdoutLines: renderRunInspection(inspection),
        runResult: null
    };
}
