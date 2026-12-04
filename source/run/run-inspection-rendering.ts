import { isDeepStrictEqual } from 'node:util';
import { formatCaseId, workIdentityKey } from '../engine/identity.ts';
import { createReportingContext, type ReportingContext } from '../engine/reporting-context.ts';
import {
    type BriefDiagnosticGrouping,
    briefGroupLines,
    createBriefDiagnosticGrouping
} from '../reporters/brief-diagnostic-grouping.ts';
import { failureIntents } from '../reporters/brief-reporter-rendering.ts';
import { failureFollowUpLines } from '../reporters/failure-follow-up-rendering.ts';
import { benchmarkProfilingAdapter, formatBenchmarkProfileReport } from './benchmark-profile-report.ts';
import type { RunRecordArtifact } from './run-record-outcomes.ts';
import type { WholeRunInspection as RunInspection } from './run-inspection-types.ts';

import { limitHistoryPreview, previewWithDiagnosticTotals } from './history-preview.ts';

type RetainedInspection = Exclude<RunInspection, { readonly kind: 'unavailable'; }>;
type DetailedInspection = Extract<RunInspection, { readonly kind: 'detailed'; }>;
type DetailedResult = NonNullable<DetailedInspection['result']>;
type RecordedRun = Exclude<RetainedInspection, { readonly kind: 'summary'; }>;
type RecordedErrors = NonNullable<RecordedRun['result']>['runnerErrors'];
type PassingAttempts = ReadonlyMap<string, ReadonlyMap<number, boolean>>;

function renderError(error: RecordedErrors[number]): string {
    const work = error.attributedToWork;
    const caseLabel = error.attributedTo === null ? 'run' : formatCaseId(error.attributedTo);
    const scope = work === null || work === undefined ? caseLabel : workIdentityKey(work);
    const attempt = error.attributedToAttempt === null ? '' : ` attempt ${error.attributedToAttempt.index}`;
    return `runner error [${scope}${attempt}] ${error.message}`;
}

function* renderErrors(errors: RecordedErrors, groups: BriefDiagnosticGrouping): Iterable<string> {
    for (const [ position, error ] of errors.entries()) {
        if (groups.observe({ kind: 'runner-error', error }, { kind: 'runner-error', error, position }) === 'render') {
            yield renderError(error);
        }
    }
}

function describeAttachmentCompleteness(
    content: Extract<
        RunRecordArtifact['payload'],
        { readonly kind: 'runtime-attachment'; }
    >['content']
): string {
    if (content.kind === 'omitted') {
        return ` (${content.reason})`;
    }
    if (content.kind !== 'json' && content.completion.kind !== 'complete') {
        return ` (${content.completion.kind}: ${content.completion.reason})`;
    }
    return '';
}

function describeArtifactCompleteness(payload: RunRecordArtifact['payload']): string {
    if (payload.kind === 'runtime-attachment') {
        return describeAttachmentCompleteness(payload.content);
    }
    const completeness: unknown = Reflect.get(payload, 'completeness');
    return typeof completeness === 'string' && completeness !== 'complete' ? ` (${completeness})` : '';
}

type RecordedTest = DetailedResult['perTest'][number];
type RecordedAttempt = RecordedTest['attempts'][number];

type HistoricalDiagnostics = {
    readonly context: ReportingContext;
    readonly groups: BriefDiagnosticGrouping;
};

type OutcomePosition = {
    readonly attempt: RecordedAttempt;
    readonly final: boolean;
};

function isQuietAttempt(attempt: RecordedAttempt): boolean {
    return attempt.verdict === 'pass' || attempt.verdict === 'skip';
}

function mirroredFailures(position: OutcomePosition): readonly unknown[] {
    const { attempt, final } = position;
    return final && !isQuietAttempt(attempt) && attempt.outcome?.kind === 'fail' ? attempt.outcome.failures : [];
}

type RecordedFailure = Extract<RecordedTest['outcome'], { readonly kind: 'fail'; }>['failures'][number];
type RecordedFailureMember = {
    readonly kind: 'failure';
    readonly work: RecordedTest['workId'];
    readonly attempt: number;
    readonly position: number;
    readonly final: boolean;
};

function* renderRecordedFailure(
    failure: RecordedFailure,
    member: RecordedFailureMember,
    reporting: HistoricalDiagnostics,
    id: RecordedTest['id']
): Iterable<string> {
    if (reporting.groups.observe({ kind: 'failure', failure }, member) === 'render') {
        for (const intent of failureIntents(id, failure, reporting.context)) {
            yield intent.text;
        }
    }
}

function* renderOutcome(
    test: RecordedTest,
    position: OutcomePosition,
    reporting: HistoricalDiagnostics
): Iterable<string> {
    const { attempt, final } = position;
    const { outcome } = final ? test : attempt;
    if (outcome?.kind !== 'fail') {
        return;
    }
    const mirrored = mirroredFailures(position);
    for (const [ index, failure ] of outcome.failures.entries()) {
        const member = {
            kind: 'failure',
            work: test.workId,
            attempt: attempt.attempt.index,
            position: index,
            final
        } as const;
        if (!isDeepStrictEqual(failure, mirrored[index])) {
            yield* renderRecordedFailure(failure, member, reporting, test.id);
        }
    }
}

function* renderAttempt(
    test: RecordedTest,
    attempt: RecordedAttempt,
    reporting: HistoricalDiagnostics
): Iterable<string> {
    if (!isQuietAttempt(attempt)) {
        yield `${attempt.verdict} ${workIdentityKey(test.workId)} attempt ${attempt.attempt.index}`;
        yield* renderOutcome(test, { attempt, final: false }, reporting);
    }
}

function* renderTests(tests: DetailedResult['perTest'], reporting: HistoricalDiagnostics): Iterable<string> {
    for (const test of tests) {
        if (test.verdict !== 'pass' && test.verdict !== 'skip') {
            yield `${test.verdict} ${workIdentityKey(test.workId)}`;
        }
        for (const attempt of test.attempts) {
            yield* renderAttempt(test, attempt, reporting);
        }
        const attempt = test.attempts.at(-1) ?? test.attempts[0];
        yield* renderOutcome(test, { attempt, final: true }, reporting);
    }
}

function collectQuietAttempts(tests: DetailedResult['perTest']): PassingAttempts {
    const passing = new Map<string, Map<number, boolean>>();
    for (const test of tests) {
        const work = workIdentityKey(test.workId);
        const attempts = passing.get(work) ?? new Map<number, boolean>();
        for (const { attempt, verdict } of test.attempts) {
            const quiet = verdict === 'pass' || verdict === 'skip';
            attempts.set(attempt.index, quiet && attempts.get(attempt.index) !== false);
        }
        passing.set(work, attempts);
    }
    return passing;
}

function describeArtifactScope(id: RunRecordArtifact['id']): string {
    return id.scope.kind === 'run' ? 'run' : workIdentityKey({
        case: id.scope.case,
        runtimes: id.runtimes,
        workload: id.workload,
        familyVariant: id.familyVariant
    });
}

function* renderArtifact(entry: DetailedInspection['artifacts'][number], scope: string): Iterable<string> {
    const { artifact, availability, files } = entry;
    const { id, payload } = artifact;
    const attempt = id.attempt === null ? '' : ` attempt ${id.attempt.index}`;
    if (payload.kind === 'captured-output') {
        const capture = payload.truncated ? ' (capture truncated)' : '';
        yield `${payload.stream} [${scope}${attempt}]${capture} ${payload.text}`;
        return;
    }
    yield `artifact ${id.subtype} [${scope}${attempt}] ${availability}${describeArtifactCompleteness(payload)}`;
    for (const file of files) {
        yield `  ${file.path} (${file.availability})`;
    }
}

function* renderScopedArtifact(entry: DetailedInspection['artifacts'][number], scope: string): Iterable<string> {
    const { artifact } = entry;
    if (artifact.payload.kind === 'adapter' && artifact.payload.adapter === benchmarkProfilingAdapter) {
        yield* formatBenchmarkProfileReport({ artifacts: [ artifact ] });
    } else {
        yield* renderArtifact(entry, scope);
    }
}

function shouldHideOutput(artifact: RunRecordArtifact, scope: string, passing: PassingAttempts): boolean {
    const index = artifact.id.attempt?.index;
    return artifact.payload.kind === 'captured-output' && index !== undefined &&
        passing.get(scope)?.get(index) === true;
}

function* renderArtifacts(artifacts: DetailedInspection['artifacts'], passing: PassingAttempts): Iterable<string> {
    let hiddenOutput = 0;
    for (const entry of artifacts) {
        const scope = describeArtifactScope(entry.artifact.id);
        if (shouldHideOutput(entry.artifact, scope, passing)) {
            hiddenOutput += 1;
        } else {
            yield* renderScopedArtifact(entry, scope);
        }
    }
    if (hiddenOutput > 0) {
        yield `${hiddenOutput} passing or skipped output entries omitted from preview.`;
    }
}

function* renderResourceFailures(
    checks: DetailedResult['resourceChecks'],
    groups: BriefDiagnosticGrouping
): Iterable<string> {
    for (const snapshot of checks) {
        if (snapshot.interval.kind === 'lifetime') {
            for (const [ position, finding ] of snapshot.failures.entries()) {
                const decision = groups.observe(
                    { kind: 'resource-finding', snapshot, finding },
                    { kind: 'resource-finding', snapshot, position }
                );
                if (decision === 'render') {
                    const target = finding.target === null ? '' : ` (${finding.target})`;
                    yield `resource failure [run] ${snapshot.resource}${target}: ${finding.check.summary}`;
                }
            }
        }
    }
}

function historicalReportingContext(facts: DetailedInspection['facts']): ReportingContext {
    const projectRoot = facts?.environment.projectRoot ?? null;
    const policy = facts?.execution.failureArtifacts;
    return createReportingContext(
        policy === undefined
            ? { projectRoot }
            : { projectRoot, failureArtifacts: policy }
    );
}

function* renderDiagnostics(run: RecordedRun, groups: BriefDiagnosticGrouping): Iterable<string> {
    if (run.result !== null) {
        yield* renderErrors(run.result.runnerErrors, groups);
    }
    if (run.kind === 'detailed' && run.result !== null) {
        yield* renderResourceFailures(run.result.resourceChecks, groups);
        yield* renderTests(run.result.perTest, { groups, context: historicalReportingContext(run.facts) });
    }
}

function* renderEvidence(run: RecordedRun): Iterable<string> {
    if (run.kind === 'compact') {
        yield `Detailed evidence: ${run.detailAvailability}.`;
    } else if (run.result === null) {
        yield 'No result was recorded.';
    } else {
        yield* failureFollowUpLines(run.failureFollowUp);
        yield* renderArtifacts(run.artifacts, collectQuietAttempts(run.result.perTest));
    }
}

function* renderSummary(run: Extract<RetainedInspection, { readonly kind: 'summary'; }>): Iterable<string> {
    const { summary } = run;
    yield `Historical run ${run.runId} ${summary.status} ${summary.startedAt}`;
    yield `Profile ${summary.profile} (${summary.testFamily})`;
    if (summary.durationMicroseconds !== null) {
        yield `Duration ${summary.durationMicroseconds} us`;
    }
    yield `Detailed evidence: ${run.detailAvailability}.`;
}

function* renderRunHeader(run: RecordedRun): Iterable<string> {
    yield `Historical run ${run.runId} (${run.recordKind}) ${run.status} ${run.startedAt}`;
    if (run.facts !== null) {
        yield `Profile ${run.facts.execution.profile} (${run.facts.execution.testFamily})`;
    }
    if (run.result !== null) {
        const { summary } = run.result;
        yield `Result ${run.result.status} planned=${summary.planned} passed=${summary.passed} ` +
            `failed=${summary.failed} ` +
            `inconclusive=${summary.inconclusive} skipped=${summary.skipped} crashed=${summary.crashed} ` +
            `process-exhausted=${summary.processExhausted} runtime-policy=${summary.runtimePolicy}`;
    }
}

export function renderRunInspection(run: RetainedInspection): readonly string[] {
    if (run.kind === 'summary') {
        return Array.from(limitHistoryPreview(renderSummary(run)));
    }
    const groups = createBriefDiagnosticGrouping();
    return previewWithDiagnosticTotals(
        Array.from(renderRunHeader(run)),
        renderDiagnostics(run, groups),
        briefGroupLines(groups, run.kind === 'detailed' ? 'retained' : 'unavailable', run.runId),
        renderEvidence(run)
    );
}
