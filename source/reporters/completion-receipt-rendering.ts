import { projectCompletionReceipt, type CompletionReceipt } from '../engine/completion-receipt.ts';
import type { RunCompletionState, RunResult } from '../engine/run-result.ts';
import { describeCompletionEvidence } from './completion-evidence.ts';

function formatCount(count: number | null | undefined): string {
    return String(count ?? '?');
}

const verdictLabels = [
    [ 'pass', 'passed' ],
    [ 'fail', 'failed' ],
    [ 'skip', 'skipped' ],
    [ 'inconclusive', 'inconclusive' ],
    [ 'process-exhausted', 'processExhausted' ],
    [ 'runtime-policy', 'runtimePolicy' ],
    [ 'crashed', 'crashed' ]
] as const;

function formatVerdicts(verdicts: CompletionReceipt['verdicts']): string {
    return verdictLabels
        .map(function format(label) {
            const [ verdict, name ] = label;
            return `${name}=${formatCount(verdicts?.[verdict])}`;
        })
        .join(' ');
}

export function formatCompletionReceipt(receipt: CompletionReceipt): string {
    const { selected, completed, unfinished, verdicts, execution, runnerErrors, evidence } = receipt;
    const detail = evidence.detail === null ? '' : ` detail=${evidence.detail}`;
    const omissions = evidence.omissions.length === 0 ? 'unverified' : evidence.omissions.join(',');
    const work = `selected=${formatCount(selected)} completed=${formatCount(completed)} unfinished=${
        formatCount(unfinished)
    }`;
    const completion = `execution=${execution} runnerErrors=${
        formatCount(runnerErrors)
    } evidence=${omissions}${detail}`;
    return `${work} ${formatVerdicts(verdicts)} ${completion}`;
}

function hasSelectedWorkCount(result: RunResult, execution: RunCompletionState): boolean {
    return execution !== 'not-started' &&
        (execution !== 'interrupted' || result.planStatus !== 'empty-selection' || result.summary.planned > 0);
}

export function describeLiveReceipt(
    result: RunResult,
    execution: RunCompletionState,
    omissions: boolean
): CompletionReceipt {
    const hasPlan = hasSelectedWorkCount(result, execution);
    return projectCompletionReceipt({
        selection: hasPlan ? result.summary.planned : null,
        finalWork: hasPlan || result.perTest.length > 0 ? result.perTest : null,
        execution,
        resultStatus: result.status,
        runnerErrors: result.runnerErrors.length,
        evidence: describeCompletionEvidence(result, null, omissions)
    });
}
