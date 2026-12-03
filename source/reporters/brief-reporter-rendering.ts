import { formatCaseLabel, type CaseId } from '../engine/identity.ts';
import type { OutputLineIntent } from '../engine/reporter-output.ts';
import { formatSourceLocation, type ReportingContext } from '../engine/reporting-context.ts';
import type { RunReport, RunResult, RunnerError, TestFailure } from '../engine/run-result.ts';
import { reportedResourceChecks } from './resource-check-rendering.ts';
import { primaryFailureSourceLocation } from './failure-location.ts';
import { formatFailureSummary, formatPropertyDiagnostics } from './failure-summary.ts';
import { briefFailureExcerpt } from './brief-failure-excerpt.ts';
import { failureArtifactReferenceLines, failureFollowUpLines } from './failure-follow-up-rendering.ts';
import { formatCoverageSummaryLines, formatTimingOffenderLines, formatTimingSummary } from './run-summary-rendering.ts';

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

export function failureIntent(
    id: CaseId,
    failure: TestFailure,
    context: ReportingContext
): OutputLineIntent {
    const title = formatCaseLabel(id);
    const location = primaryFailureSourceLocation(failure);
    const locationText = location === null ? null : formatSourceLocation(location, context);
    const origin = locationText === null ? title : `${locationText} ${title}`;

    return stdout(`fail ${origin}: ${formatFailureSummary(failure)}`, {
        location,
        severity: 'error',
        title
    });
}

export function failureIntents(
    id: CaseId,
    failure: TestFailure,
    context: ReportingContext
): readonly OutputLineIntent[] {
    return [
        failureIntent(id, failure, context),
        ...briefFailureExcerpt(failure, context).map(function excerptLine(line) {
            return stdout(`  ${line}`, null);
        })
    ];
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

function finishIntent(result: RunResult): OutputLineIntent {
    const { summary } = result;
    const discoveryCounts = `done status=${result.status} discovered=${summary.discovered} planned=${summary.planned}`;
    const executionCounts = `executed=${executedCount(result)} passed=${summary.passed} failed=${summary.failed}`;
    const totalMicroseconds = result.timings.summary.totalWallTimeMicroseconds;
    const remainingCounts = `skipped=${summary.skipped} inconclusive=${summary.inconclusive} ` +
        `processExhausted=${summary.processExhausted} runtimePolicy=${summary.runtimePolicy} ` +
        `crashed=${summary.crashed} ` +
        `ms=${totalMicroseconds / microsecondsPerMillisecond}`;

    return stdout(
        `${discoveryCounts} ${executionCounts} ${retryCountSummary(result)}${remainingCounts} timing="${
            formatTimingSummary(result)
        }"`,
        null
    );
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
    followUp: RunReport['failureFollowUp']
): readonly OutputLineIntent[] {
    return [
        finishIntent(result),
        ...propertyDiagnosticIntents(result),
        ...[ ...failureArtifactReferenceLines(result), ...failureFollowUpLines(followUp) ].map(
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

export function briefFailureIntents(result: RunResult, context: ReportingContext): readonly OutputLineIntent[] {
    return [
        ...reportedResourceChecks(result)
            .filter(function lifetime(snapshot) {
                return snapshot.interval.kind === 'lifetime';
            })
            .flatMap(function lifetimeFailures(snapshot) {
                return snapshot.failures.map(function findingIntent(finding) {
                    const target = finding.target === null ? '' : ` (${finding.target})`;
                    return stdout(`fail ${snapshot.resource}${target}: ${finding.check.summary}`, null);
                });
            }),
        ...result.perTest.flatMap(function finalFailureIntents(testResult) {
            return testResult.outcome?.kind === 'fail'
                ? testResult.outcome.failures.flatMap(function finalFailureIntent(failure) {
                    return failureIntents(testResult.id, failure, context);
                })
                : [];
        })
    ];
}
