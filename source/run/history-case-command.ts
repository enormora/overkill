import type { ResolvedHistoryScope } from './history-types.ts';
import { inspectCasesByFileAndTitle } from './case-history-inspection.ts';
import type { RecordedCaseHistory } from './case-history-inspection-types.ts';
import { commandLineExitCodes, type CommandLineRunnerResult } from './command-line-command.ts';
import { RunResolutionError } from './run-errors.ts';
import type { CaseFileAndTitle } from './run-selection-filters.ts';

function renderCaseHistory(history: RecordedCaseHistory): readonly string[] {
    const { caseId, counters, observations } = history;
    return [
        `Case ${JSON.stringify(caseId)}`,
        `Passed ${counters.passed}, failed ${counters.failed}, ` +
        `skipped ${counters.skipped}, inconclusive ${counters.inconclusive}`,
        'RUN ID\tOBSERVED\tSTATUS\tDETAIL\tCHECKOUT',
        ...observations.map(function observationLine({ runId, observedAt, status, detailAvailability, checkout }) {
            return [ runId, observedAt, status, detailAvailability, checkout ?? 'unknown' ].join('\t');
        })
    ];
}

export async function showHistoryCases(
    directory: string,
    selectors: CaseFileAndTitle,
    scope: ResolvedHistoryScope
): Promise<CommandLineRunnerResult> {
    const { file, title } = selectors;
    if (file.trim().length === 0 || title.trim().length === 0) {
        throw new RunResolutionError(
            'Case history requires nonempty file and title selectors.',
            undefined,
            'invalid-request'
        );
    }

    const histories = await inspectCasesByFileAndTitle(directory, selectors, scope);
    if (histories.length === 0) {
        return {
            exitCode: commandLineExitCodes.runnerError,
            fallbackDiagnostics: [
                `No retained case history matches file ${JSON.stringify(file)} and title ${JSON.stringify(title)}.`
            ],
            stdoutLines: [],
            runResult: null
        };
    }
    return {
        exitCode: commandLineExitCodes.pass,
        fallbackDiagnostics: [],
        stdoutLines: histories.flatMap(renderCaseHistory),
        runResult: null
    };
}
