import type { OutputLineIntent } from '../engine/reporter-output.ts';
import {
    defineReporter,
    type DefinedReporter,
    type RealTimeReporter,
    type ReporterEvent,
    type RunFacts
} from '../engine/reporter.ts';
import { createBriefFailureRendering, failureIntents, type BriefFailureRendering } from './brief-failure-rendering.ts';
import {
    type BriefDiagnosticGrouping,
    createBriefDiagnosticGrouping
} from './brief-diagnostic-grouping.ts';
import {
    briefDiagnosticSummaryIntents,
    briefReporterSinks,
    type BriefReporterSinks,
    briefSummaryIntents,
    hasOmittedGroupMembers,
    runnerErrorIntent,
    stdout
} from './brief-reporter-rendering.ts';
import { formatRunFactSummary } from './run-summary-rendering.ts';

const progressInterval = 100;

type BriefReporterState = {
    readonly completed: number;
    readonly failed: number;
    readonly planned: number | null;
};

type BriefReporterUpdate = {
    readonly intents: readonly OutputLineIntent[];
    readonly state: BriefReporterState;
};

function readPlannedCount(facts: RunFacts): number | null {
    const { cases } = facts;

    return Array.isArray(cases) ? cases.length : null;
}

function progressIntent(state: BriefReporterState): OutputLineIntent {
    const planned = state.planned === null ? '?' : String(state.planned);

    return stdout(`progress ${state.completed}/${planned} failed=${state.failed}`, null);
}

function shouldReportProgress(state: BriefReporterState): boolean {
    if (state.completed === 0 || state.completed % progressInterval !== 0) {
        return false;
    }

    return state.planned === null || state.completed < state.planned;
}

function updateForCompletedTest(state: BriefReporterState, failed: boolean): BriefReporterState {
    return {
        completed: state.completed + 1,
        failed: failed ? state.failed + 1 : state.failed,
        planned: state.planned
    };
}

function testEndUpdate(
    state: BriefReporterState,
    event: Extract<ReporterEvent, { readonly kind: 'test-end'; }>,
    rendering: BriefFailureRendering,
    groups: BriefDiagnosticGrouping
): BriefReporterUpdate {
    if (event.completion === 'retry') {
        return { intents: [ stdout(`retry ${event.attempt + 1}: ${event.case.title}`, null) ], state };
    }
    const nextState = updateForCompletedTest(state, event.verdict === 'fail');

    if (event.outcome?.kind !== 'fail') {
        return {
            intents: shouldReportProgress(nextState) ? [ progressIntent(nextState) ] : [],
            state: nextState
        };
    }

    const intents = event.outcome.failures.flatMap(function toFailureIntents(failure, position) {
        const decision = groups.observe(
            { kind: 'failure', failure },
            { kind: 'failure', work: event.workId, attempt: event.attempt, position, final: false }
        );
        return decision === 'render' ? failureIntents(event.case, failure, rendering) : [];
    });

    return {
        intents: [
            ...intents,
            ...shouldReportProgress(nextState) ? [ progressIntent(nextState) ] : []
        ],
        state: nextState
    };
}

function runStartIntent(event: Extract<ReporterEvent, { readonly kind: 'run-start'; }>): OutputLineIntent {
    const summary = formatRunFactSummary(event.facts);
    const details = summary === null ? '' : ` ${summary}`;

    return stdout(`run ${event.root.title}${details}`, null);
}

export function createBriefReporter(): DefinedReporter<RealTimeReporter<BriefReporterSinks>> {
    return defineReporter(function createBriefRuntimeReporter(context) {
        let state: BriefReporterState = {
            completed: 0,
            failed: 0,
            planned: null
        };

        let groups: BriefDiagnosticGrouping | null = createBriefDiagnosticGrouping();
        let runnerErrors = 0;
        const rendering = createBriefFailureRendering(context);

        function reportRunnerError(
            error: Extract<ReporterEvent, { readonly kind: 'runner-error'; }>['error']
        ): readonly OutputLineIntent[] {
            const position = runnerErrors;
            runnerErrors += 1;
            const decision = groups?.observe(
                { kind: 'runner-error', error },
                { kind: 'runner-error', error, position }
            );
            return decision === 'suppress' ? [] : [ runnerErrorIntent(error) ];
        }

        return {
            dispose() {
                groups = null;
            },
            kind: 'real-time',
            name: 'brief',
            sinks: briefReporterSinks,

            onEvent(event) {
                if (event.kind === 'run-start') {
                    state = {
                        completed: state.completed,
                        failed: state.failed,
                        planned: readPlannedCount(event.facts)
                    };

                    return [ runStartIntent(event) ];
                }

                if (groups !== null && event.kind === 'test-end') {
                    const update = testEndUpdate(state, event, rendering, groups);
                    state = update.state;

                    return update.intents;
                }

                if (event.kind === 'runner-error') {
                    return reportRunnerError(event.error);
                }

                return [];
            },

            onFinish({ result, failureFollowUp, context: reportContext }) {
                const completed = groups;
                groups = null;
                return [
                    ...completed === null ? [] : briefDiagnosticSummaryIntents(completed, reportContext.id),
                    ...briefSummaryIntents(
                        result,
                        failureFollowUp,
                        reportContext.execution,
                        rendering.omissions.hasOmissions() || hasOmittedGroupMembers(completed)
                    )
                ];
            }
        };
    });
}
