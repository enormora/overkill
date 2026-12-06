import type { OutputLineIntent } from '../engine/reporter-output.ts';
import {
    describeRunCompletion,
    type RunCompletionState,
    type RunReport,
    type RunResult,
    type RunnerError
} from '../engine/run-result.ts';
import { describeLiveReceipt, formatCompletionReceipt } from './completion-receipt-rendering.ts';
import { formatPropertyDiagnostics } from './failure-summary.ts';
import { failureArtifactReferenceLines, failureFollowUpLines } from './failure-follow-up-rendering.ts';
import { formatCoverageSummaryLines, formatTimingOffenderLines, formatTimingSummary } from './run-summary-rendering.ts';

import {
    type BriefDiagnosticGrouping,
    briefGroupLines
} from './brief-diagnostic-grouping.ts';

const microsecondsPerMillisecond = 1000;

export type BriefReporterSinks = readonly [{ readonly kind: 'stdout-managed-primary'; }];

export const briefReporterSinks: BriefReporterSinks = [ { kind: 'stdout-managed-primary' } ];

export function stdout(text: string, annotation: OutputLineIntent['annotation']): OutputLineIntent {
    return {
        annotation,
        kind: 'stdout-line',
        role: 'primary',
        text
    };
}

export function briefDiagnosticSummaryIntents(
    groups: BriefDiagnosticGrouping,
    runId: string | null
): readonly OutputLineIntent[] {
    return Array.from(
        briefGroupLines(groups, runId === null ? 'unavailable' : 'unconfirmed', runId),
        function renderGroup(line) {
            return stdout(line, null);
        }
    );
}

function executedCount(result: RunResult): number {
    const { summary } = result;

    return summary.passed + summary.failed + summary.skipped + summary.inconclusive +
        summary.processExhausted + summary.crashed;
}

function retryCountSummary(result: RunResult): string {
    const count = result
        .perTest
        .filter(function retried(testResult) {
            return testResult.retried !== null;
        })
        .length;
    return count === 0 ? '' : `retried=${count} `;
}

function finishIntent(result: RunResult, execution: RunCompletionState, omissions: boolean): OutputLineIntent {
    const { summary } = result;
    const receipt = describeLiveReceipt(result, execution, omissions);
    const discovery = `done status=${result.status} discovered=${summary.discovered} planned=${
        receipt.selected ?? '?'
    }`;
    const milliseconds = result.timings.summary.totalWallTimeMicroseconds / microsecondsPerMillisecond;
    const executed = receipt.selected === null ? '?' : executedCount(result);
    const counts = `${discovery} executed=${executed} ${retryCountSummary(result)}${formatCompletionReceipt(receipt)}`;
    return stdout(`${counts} ms=${milliseconds} timing="${formatTimingSummary(result)}"`, null);
}

export function runnerErrorIntent(error: RunnerError): OutputLineIntent {
    return stdout(`runner-error ${error.message}`, {
        location: null,
        severity: 'error',
        title: 'Runner error'
    });
}

function propertyDiagnosticIntents(result: RunResult): readonly OutputLineIntent[] {
    return result.perTest.flatMap(function propertyDiagnostics(testResult) {
        return formatPropertyDiagnostics(testResult.property).map(function diagnosticIntent(line) {
            return stdout(`${testResult.id.title}: ${line}`, null);
        });
    });
}

export function briefSummaryIntents(
    result: RunResult,
    followUp: RunReport['failureFollowUp'],
    execution: RunCompletionState | undefined,
    renderedWithOmissions: boolean
): readonly OutputLineIntent[] {
    const references = failureArtifactReferenceLines(result);
    const omittedReferences = references.some(function omitted(line) {
        return /^\d+ artifact references omitted /u.test(line);
    });
    return [
        finishIntent(
            result,
            execution ?? describeRunCompletion(result.runnerErrors, 'completed'),
            renderedWithOmissions || omittedReferences
        ),
        ...propertyDiagnosticIntents(result),
        ...[ ...references, ...failureFollowUpLines(followUp) ].map(
            function evidenceIntent(line) {
                return stdout(line, null);
            }
        ),
        ...formatCoverageSummaryLines(result).map(function coverageIntent(line) {
            return stdout(line, null);
        }),
        ...formatTimingOffenderLines(result).map(function timingIntent(line) {
            return stdout(line, null);
        })
    ];
}

export function hasOmittedGroupMembers(groups: BriefDiagnosticGrouping | null): boolean {
    return Iterator.from(groups?.summaries() ?? []).some(function omittedMembers(group) {
        return group.occurrences > group.members.length;
    });
}
