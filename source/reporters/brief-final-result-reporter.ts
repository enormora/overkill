import type { ReportingContext } from '../engine/reporting-context.ts';
import type { OutputLineIntent } from '../engine/reporter-output.ts';
import type { RunResult } from '../engine/run-result.ts';
import { defineReporter, type DefinedReporter, type FinalResultReporter } from '../engine/reporter.ts';
import { reportedResourceChecks } from './resource-check-rendering.ts';
import { type BriefDiagnosticGrouping, createBriefDiagnosticGrouping } from './brief-diagnostic-grouping.ts';
import {
    briefDiagnosticSummaryIntents,
    briefReporterSinks,
    type BriefReporterSinks,
    briefSummaryIntents,
    failureIntents,
    stdout,
    runnerErrorIntent
} from './brief-reporter-rendering.ts';

function briefFailureIntents(
    result: RunResult,
    context: ReportingContext,
    groups: BriefDiagnosticGrouping
): readonly OutputLineIntent[] {
    return [
        ...reportedResourceChecks(result)
            .filter(function lifetime(snapshot) {
                return snapshot.interval.kind === 'lifetime';
            })
            .flatMap(function lifetimeFailures(snapshot) {
                return snapshot.failures.flatMap(function findingIntent(finding, position) {
                    const decision = groups.observe(
                        { kind: 'resource-finding', snapshot, finding },
                        { kind: 'resource-finding', snapshot, position }
                    );
                    if (decision === 'suppress') {
                        return [];
                    }
                    const target = finding.target === null ? '' : ` (${finding.target})`;
                    return [ stdout(`fail ${snapshot.resource}${target}: ${finding.check.summary}`, null) ];
                });
            }),
        ...result.perTest.flatMap(function finalFailureIntents(testResult) {
            return testResult.outcome?.kind === 'fail'
                ? testResult.outcome.failures.flatMap(function finalFailureIntent(failure, position) {
                    const attempt = testResult.attempts.at(-1) ?? testResult.attempts[0];
                    const decision = groups.observe(
                        { kind: 'failure', failure },
                        {
                            kind: 'failure',
                            work: testResult.workId,
                            attempt: attempt.attempt.index,
                            position,
                            final: true
                        }
                    );
                    return decision === 'render' ? failureIntents(testResult.id, failure, context) : [];
                })
                : [];
        }),
        ...result.runnerErrors.flatMap(function renderError(error, position) {
            const decision = groups.observe(
                { kind: 'runner-error', error },
                { kind: 'runner-error', error, position }
            );
            return decision === 'render' ? [ runnerErrorIntent(error) ] : [];
        })
    ];
}

export function createBriefFinalResultReporter(): DefinedReporter<FinalResultReporter<BriefReporterSinks>> {
    return defineReporter(function createBriefFinalResultRuntimeReporter(context) {
        return {
            dispose: null,
            kind: 'final-result',
            name: 'brief-final-result',
            sinks: briefReporterSinks,

            onResult({ result, failureFollowUp, context: reportContext }) {
                const groups = createBriefDiagnosticGrouping();
                return [
                    ...briefFailureIntents(result, context, groups),
                    ...briefDiagnosticSummaryIntents(groups, reportContext.id),
                    ...briefSummaryIntents(result, failureFollowUp)
                ];
            }
        };
    });
}
