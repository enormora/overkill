import { isDeepStrictEqual } from 'node:util';
import { formatCaseId, workIdentityKey } from '../engine/identity.ts';
import { createReportingContext, type ReportingContext } from '../engine/reporting-context.ts';
import { formatFailure } from '../reporters/line-failure-rendering.ts';
import type { RunnerError } from '../engine/run-result.ts';
import type { RunRecordArtifact } from './run-record-outcomes.ts';
import type { RunInspection } from './run-inspection-types.ts';

const entryLimit = 100;
const byteLimit = 32_768;
const hexadecimal = 16;
const escapeWidth = 2;
type RetainedInspection = Exclude<RunInspection, { readonly kind: 'unavailable'; }>;
type DetailedInspection = Extract<RunInspection, { readonly kind: 'detailed'; }>;
type DetailedResult = NonNullable<DetailedInspection['result']>;
type PassingAttempts = ReadonlyMap<string, ReadonlyMap<number, boolean>>;

function* renderErrors(errors: readonly RunnerError[]): Iterable<string> {
    for (const error of errors) {
        const work = error.attributedToWork;
        const caseLabel = error.attributedTo === null ? 'run' : formatCaseId(error.attributedTo);
        const scope = work === null || work === undefined ? caseLabel : workIdentityKey(work);
        const attempt = error.attributedToAttempt === null ? '' : ` attempt ${error.attributedToAttempt.index}`;
        yield `runner error [${scope}${attempt}] ${error.message}`;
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

function* renderOutcome(outcome: RecordedTest['outcome'], context: ReportingContext): Iterable<string> {
    if (outcome?.kind === 'fail') {
        for (const failure of outcome.failures) {
            yield* formatFailure(failure, context);
        }
    }
}

function* renderAttempt(
    attempt: RecordedAttempt,
    work: string,
    context: ReportingContext
): Iterable<string> {
    const { index } = attempt.attempt;
    const quiet = attempt.verdict === 'pass' || attempt.verdict === 'skip';
    if (!quiet) {
        yield `${attempt.verdict} ${work} attempt ${index}`;
        yield* renderOutcome(attempt.outcome, context);
    }
}

function* renderTests(
    tests: DetailedResult['perTest'],
    context: ReportingContext
): Iterable<string> {
    for (const test of tests) {
        const work = workIdentityKey(test.workId);
        if (test.verdict !== 'pass' && test.verdict !== 'skip') {
            yield `${test.verdict} ${work}`;
        }
        for (const attempt of test.attempts) {
            yield* renderAttempt(attempt, work, context);
        }
        if (
            test.attempts.every(function differsFromFinalOutcome(attempt) {
                return !isDeepStrictEqual(attempt.outcome, test.outcome);
            })
        ) {
            yield* renderOutcome(test.outcome, context);
        }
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
            yield* renderArtifact(entry, scope);
        }
    }
    if (hiddenOutput > 0) {
        yield `${hiddenOutput} passing or skipped output entries omitted from preview.`;
    }
}

function* renderResourceFailures(checks: DetailedResult['resourceChecks']): Iterable<string> {
    for (const snapshot of checks) {
        if (snapshot.interval.kind === 'lifetime') {
            for (const finding of snapshot.failures) {
                const target = finding.target === null ? '' : ` (${finding.target})`;
                yield `resource failure [run] ${snapshot.resource}${target}: ${finding.check.summary}`;
            }
        }
    }
}

function* renderDetailedEvidence(run: DetailedInspection): Iterable<string> {
    const { facts, result } = run;
    if (result === null) {
        yield 'No result was recorded.';
        return;
    }
    const context = createReportingContext({ projectRoot: facts?.environment.projectRoot ?? null });
    yield* renderResourceFailures(result.resourceChecks);
    yield* renderTests(result.perTest, context);
    yield* renderArtifacts(run.artifacts, collectQuietAttempts(result.perTest));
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

type RecordedRun = Exclude<RetainedInspection, { readonly kind: 'summary'; }>;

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
        yield* renderErrors(run.result.runnerErrors);
    }
}

function* renderInspection(run: RetainedInspection): Iterable<string> {
    if (run.kind === 'summary') {
        yield* renderSummary(run);
        return;
    }
    yield* renderRunHeader(run);
    if (run.kind === 'compact') {
        yield `Detailed evidence: ${run.detailAvailability}.`;
    } else {
        yield* renderDetailedEvidence(run);
    }
}

function escapeTerminalControls(text: string): string {
    return text.replaceAll(/\p{Cc}/gu, function escapeControl(character) {
        if (character === '\n') {
            return character;
        }
        const code = (character.codePointAt(0) ?? 0).toString(hexadecimal).padStart(escapeWidth, '0');
        return `\\x${code}`;
    });
}

function* limitPreview(lines: Iterable<string>): Iterable<string> {
    const omitted = 'Additional evidence omitted from preview.';
    const remaining = { entries: entryLimit - 1, bytes: byteLimit - Buffer.byteLength(omitted) - 1 };
    for (const entry of lines) {
        const safeEntry = escapeTerminalControls(entry);
        remaining.entries -= 1;
        remaining.bytes -= Buffer.byteLength(safeEntry) + 1;
        if (remaining.entries < 0 || remaining.bytes < 0) {
            yield omitted;
            return;
        }
        yield safeEntry;
    }
}

export function renderRunInspection(run: RetainedInspection): readonly string[] {
    return Array.from(limitPreview(renderInspection(run)));
}
