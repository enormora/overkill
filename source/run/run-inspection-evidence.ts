import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import type { FailedCheck } from '../assertion-protocol/assertion-node-shape.ts';
import { workIdentityKey } from '../engine/identity.ts';
import { createReportingContext } from '../engine/reporting-context.ts';
import { briefFailureExcerpt } from '../reporters/brief-failure-excerpt.ts';
import { briefGroupLines, createBriefDiagnosticGrouping } from '../reporters/brief-diagnostic-grouping.ts';
import { primaryFailureSourceLocation } from '../reporters/failure-location.ts';
import { formatFailureSummary } from '../reporters/failure-summary.ts';
import type { HistoryRunSummary } from './compact-history-schema.ts';
import type { RunRecordArtifact, RunRecordTestFailure } from './run-record-outcomes.ts';
import type { RunRecordResult } from './run-record-types.ts';
import { inspectRunArtifacts, listArtifactTargets } from './run-inspection-artifacts.ts';
import type { readRetainedRunRecord } from './run-inspection-record.ts';
import type { NormalizedInspectionQuery } from './run-inspection-query.ts';
import type {
    RunInspectionEntry, RunInspectionEvidenceState, RunInspectionOwner, RunInspectionSection
} from './run-inspection-types.ts';
import { inspectFailureFollowUp } from './retained-failure-follow-up.ts';

export type InspectionSnapshot = NonNullable<Awaited<ReturnType<typeof readRetainedRunRecord>>> |
    { readonly kind: 'summary'; readonly summary: HistoryRunSummary; readonly fingerprint: string; };

type Candidate = {
    readonly section: RunInspectionSection;
    readonly key: string | null;
    readonly preview: (() => readonly string[]) | null;
    readonly read: () => RunInspectionEntry;
    readonly resolve: (() => Promise<RunInspectionEntry>) | null;
};
type Work = RunRecordResult['perTest'][number];
type Owner = Extract<RunInspectionOwner, { readonly kind: 'work'; }>;
type Failure = { readonly owner: Owner; readonly key: string; readonly position: number; readonly final: boolean; readonly failure: RunRecordTestFailure; };
const runOwner = { kind: 'run' } as const;

function workOwner(work: Owner['work'], attempt: number | null): Owner {
    return { kind: 'work', work, attempt };
}

function candidate(section: RunInspectionSection, entry: RunInspectionEntry): Candidate {
    return { section, key: 'key' in entry ? entry.key : null, preview: null, read: () => entry, resolve: null };
}

function matchesOwner(owner: RunInspectionOwner, query: NormalizedInspectionQuery): boolean {
    if (owner.kind !== 'work') {
        return owner.kind === 'run' || (query.work.length === 0 &&
            (query.attempts.length === 0 || (owner.attempt !== null && query.attempts.includes(owner.attempt))));
    }
    return (query.work.length === 0 || query.work.includes(workIdentityKey(owner.work))) &&
        (query.attempts.length === 0 || (owner.attempt !== null && query.attempts.includes(owner.attempt)));
}

function ownerKey(owner: Owner): string {
    return JSON.stringify([ workIdentityKey(owner.work), owner.attempt ]);
}

function* enumerateFailures(test: Work): Iterable<Failure> {
    const finalAttempt = test.attempts.at(-1) ?? test.attempts[0];
    for (const [ outcome, attempt, final ] of [
        ...test.attempts.map(entry => [ entry.outcome, entry, false ] as const),
        [ test.outcome, finalAttempt, true ] as const
    ]) {
        if (outcome?.kind !== 'fail') {
            continue;
        }
        const owner = workOwner(test.workId, attempt.attempt.index);
        for (const [ position, failure ] of outcome.failures.entries()) {
            if (final && attempt.outcome?.kind === 'fail' && isDeepStrictEqual(attempt.outcome.failures[position], failure)) {
                continue;
            }
            const key = createHash('sha256').update(JSON.stringify([ ownerKey(owner), final, position ])).digest('hex');
            yield { key, owner, failure, position, final };
        }
    }
}

function* enumerateChecks(checks: readonly FailedCheck[]): Iterable<FailedCheck> {
    for (const check of checks) {
        if (check.kind === 'composite') {
            yield* enumerateChecks(check.children);
        } else {
            yield check;
        }
    }
}

function findChecks(failure: RunRecordTestFailure): readonly FailedCheck[] {
    if (failure.kind === 'assertion') {
        return failure.checks;
    }
    return failure.kind === 'resource-check' ? failure.failures.map(finding => finding.check) : [];
}

function artifactOwner({ id }: RunRecordArtifact): RunInspectionOwner {
    return id.scope.kind === 'run' ? runOwner : workOwner({
        case: id.scope.case, runtimes: id.runtimes, workload: id.workload, familyVariant: id.familyVariant
    }, id.attempt?.index ?? null);
}

function artifactOmission(payload: RunRecordArtifact['payload']): string | null {
    if (payload.kind === 'runtime-attachment') {
        const { content } = payload;
        if (content.kind === 'omitted') {
            return content.reason;
        }
        return content.kind !== 'json' && content.completion.kind !== 'complete' ? content.completion.reason : null;
    }
    return 'completeness' in payload && typeof payload.completeness === 'string' && payload.completeness !== 'complete'
        ? payload.completeness : null;
}

type Detailed = Extract<InspectionSnapshot, { readonly kind: 'detailed'; }>;

function appendDetailedEvidence(
    directory: string,
    snapshot: Detailed,
    query: NormalizedInspectionQuery,
    bySection: Readonly<Record<RunInspectionSection, Candidate[]>>,
    selected: ReadonlySet<RunInspectionSection>
): ReadonlySet<string> {
    const { record } = snapshot;
    const { result } = record;
    const failureOwners = new Set<string>();
    if (selected.has('diagnostics') && query.attempts.length === 0 && query.failures.length === 0) {
        const observed = new Set(result?.perTest.map(test => workIdentityKey(test.workId)));
        for (const work of record.identities) {
            const owner = workOwner(work, null);
            if (!observed.has(workIdentityKey(work)) && matchesOwner(owner, query)) {
                bySection.diagnostics.push(candidate('diagnostics', { kind: 'work', owner, verdict: null }));
            }
        }
    }
    if (result === null) {
        return failureOwners;
    }
    const preview = query.sections.length === 0 && query.failures.length === 0;
    const hideQuiet = preview && query.work.length === 0 && query.attempts.length === 0;
    const groups = createBriefDiagnosticGrouping();
    const context = createReportingContext({
        projectRoot: record.facts?.environment.projectRoot ?? null,
        ...(record.facts === null ? {} : { failureArtifacts: record.facts.execution.failureArtifacts })
    });
    const needsFailures = selected.has('diagnostics') || selected.has('diffs') || query.failures.length > 0;
    for (const test of result.perTest) {
        const owner = workOwner(test.workId, null);
        const quiet = test.verdict === 'pass' || test.verdict === 'skip';
        const includeWork = query.attempts.length === 0 && query.failures.length === 0 && matchesOwner(owner, query);
        if (selected.has('diagnostics') && includeWork && (!hideQuiet || !quiet)) {
            bySection.diagnostics.push(candidate('diagnostics', { kind: 'work', owner, verdict: test.verdict }));
        }
        if (selected.has('diagnostics') && query.failures.length === 0) {
            for (const attempt of test.attempts) {
                const attemptOwner = workOwner(test.workId, attempt.attempt.index);
                if (matchesOwner(attemptOwner, query) && (!hideQuiet || ![ 'pass', 'skip' ].includes(attempt.verdict))) {
                    bySection.diagnostics.push(candidate('diagnostics', {
                        kind: 'attempt', owner: attemptOwner, verdict: attempt.verdict
                    }));
                }
            }
        }
        for (const entry of needsFailures ? enumerateFailures(test) : []) {
            if (!matchesOwner(entry.owner, query) || (query.failures.length > 0 && !query.failures.includes(entry.key))) {
                continue;
            }
            failureOwners.add(ownerKey(entry.owner));
            const { failure, key } = entry;
            if (selected.has('diagnostics')) {
                const repeated = preview && groups.observe({ kind: 'failure', failure }, {
                    kind: 'failure', work: entry.owner.work, attempt: entry.owner.attempt ?? 0, position: entry.position, final: entry.final
                }) === 'suppress';
                bySection.diagnostics.push({
                    section: 'diagnostics', key,
                    preview: repeated ? () => [ 'Repeated diagnostic member' ] :
                        preview ? () => briefFailureExcerpt(failure, context) : null,
                    resolve: null,
                    read: () => ({
                        kind: 'failure', key, owner: entry.owner, failureKind: failure.kind,
                        summary: formatFailureSummary(failure), location: primaryFailureSourceLocation(failure),
                        evidence: failure.kind === 'assertion' || failure.kind === 'resource-check' ? null : failure
                    })
                });
            }
            if (selected.has('diffs')) {
                for (const { actual, expected, diff, path, summary } of enumerateChecks(findChecks(failure))) {
                    bySection.diffs.push(candidate('diffs', {
                        kind: 'diff', key, owner: entry.owner, check: { actual, expected, diff, path, summary }
                    }));
                }
            }
        }
    }
    if (preview && bySection.diagnostics.length > 0) {
        const first = bySection.diagnostics[0];
        if (first !== undefined) {
            bySection.diagnostics[0] = {
                ...first,
                preview: () => [ ...briefGroupLines(groups, 'retained', record.id), ...(first.preview?.() ?? []) ]
            };
        }
    }

    if (!selected.has('output') && !selected.has('artifacts')) {
        return failureOwners;
    }
    for (const [ index, artifact ] of result.artifacts.entries()) {
        const owner = artifactOwner(artifact);
        if (!matchesOwner(owner, query) || (owner.kind === 'run' && query.work.length + query.attempts.length > 0) ||
            (query.failures.length > 0 && (owner.kind !== 'work' || !failureOwners.has(ownerKey(owner))))) {
            continue;
        }
        if (artifact.payload.kind === 'captured-output') {
            if (selected.has('output')) {
                bySection.output.push(candidate('output', { kind: 'output', owner, value: artifact.payload }));
            }
        } else if (selected.has('artifacts')) {
            const reference = {
                kind: 'artifact' as const, owner, id: artifact.id,
                availability: 'not-recorded' as const, omission: artifactOmission(artifact.payload),
                files: listArtifactTargets(artifact).map(target => ({ path: target.path, availability: 'unavailable' as const }))
            };
            bySection.artifacts.push({
                ...candidate('artifacts', reference),
                async resolve() {
                    const [ inspected ] = await inspectRunArtifacts(directory, record, [ { artifact, ordinal: index } ]);
                    return {
                        ...reference,
                        availability: inspected?.availability ?? 'unavailable',
                        files: inspected?.files ?? []
                    };
                }
            });
        }
    }
    if (selected.has('artifacts')) {
        for (const followUp of record.failureFollowUp) {
            const owner = workOwner(followUp.workId, followUp.attempt.index);
            if (!matchesOwner(owner, query) || (query.failures.length > 0 && !failureOwners.has(ownerKey(owner)))) {
                continue;
            }
            bySection.artifacts.push({
                ...candidate('artifacts', { kind: 'follow-up', value: followUp }),
                async resolve() {
                    const action = followUp.action;
                    const witnessIndex = action.kind === 'replay-witness'
                        ? result.artifacts.findIndex(artifact => isDeepStrictEqual(artifact.id, action.artifact))
                        : -1;
                    const witness = result.artifacts[witnessIndex];
                    const references = witness === undefined ? [] :
                        await inspectRunArtifacts(directory, record, [ { artifact: witness, ordinal: witnessIndex } ]);
                    const [ value ] = await inspectFailureFollowUp([ followUp ], result, references, 'metadata');
                    return value === undefined
                        ? { kind: 'follow-up', value: { ...followUp, action: { kind: 'unavailable', reason: 'missing-context', scope: null } } }
                        : { kind: 'follow-up', value };
                }
            });
        }
    }
    return failureOwners;
}

export function enumerateRunEvidence(directory: string, snapshot: InspectionSnapshot, query: NormalizedInspectionQuery) {
    const selected = new Set<RunInspectionSection>(query.sections.length === 0 ? [ 'summary', 'diagnostics' ] : query.sections);
    const bySection: Record<RunInspectionSection, Candidate[]> = {
        summary: [], facts: [], diagnostics: [], diffs: [], output: [], artifacts: []
    };
    const record = snapshot.kind === 'summary' ? null : snapshot.record;
    const result = record?.result ?? null;
    const fallback = snapshot.kind === 'compact' ? snapshot.detailAvailability :
        snapshot.kind === 'summary' ? 'unavailable' : 'not-recorded';
    const sections: Record<RunInspectionSection, RunInspectionEvidenceState> = {
        summary: 'available', facts: record?.facts == null ? fallback : 'available',
        diagnostics: result === null ? fallback : 'available',
        diffs: snapshot.kind === 'detailed' && result !== null ? 'available' : fallback,
        output: snapshot.kind === 'detailed' && result !== null ? 'available' : fallback,
        artifacts: snapshot.kind === 'detailed' && result !== null ? 'available' : fallback
    };
    for (const section of Object.keys(bySection) as RunInspectionSection[]) {
        if (!selected.has(section)) {
            sections[section] = 'query-excluded';
        }
    }
    if (selected.has('summary')) {
        bySection.summary.push(candidate('summary', {
            kind: 'summary', value: snapshot.kind === 'summary' ? snapshot.summary : result?.summary ?? null
        }));
    }
    if (selected.has('facts') && snapshot.kind === 'detailed' && snapshot.record.kind === 'merged') {
        bySection.facts.push(candidate('facts', { kind: 'facts', name: 'lineage', value: snapshot.record.lineage }));
    }
    if (selected.has('facts') && record?.facts != null) {
        for (const [ name, value ] of Object.entries(record.facts)) {
            bySection.facts.push(candidate('facts', { kind: 'facts', name, value }));
        }
    }
    const failureOwners = snapshot.kind === 'detailed' ?
        appendDetailedEvidence(directory, snapshot, query, bySection, selected) : new Set<string>();
    if (selected.has('diagnostics') && result !== null) {
        const runDiagnostics: Candidate[] = [];
        for (const error of result.runnerErrors) {
            const attempt = error.attributedToAttempt?.index ?? null;
            const owner = error.attributedToWork != null ? workOwner(error.attributedToWork, attempt) :
                error.attributedTo === null ? runOwner : { kind: 'case', case: error.attributedTo, attempt } as const;
            const matchesFailure = query.failures.length === 0 || owner.kind === 'run' ||
                (owner.kind === 'work' && failureOwners.has(ownerKey(owner)));
            if (matchesFailure && matchesOwner(owner, query)) {
                runDiagnostics.push(candidate('diagnostics', { kind: 'runner-error', owner, error }));
            }
        }
        for (const check of result.resourceChecks) {
            if (check.interval.kind === 'lifetime') {
                for (const finding of check.failures) {
                    runDiagnostics.push(candidate('diagnostics', {
                        kind: 'resource-finding', resource: check.resource,
                        finding: { target: finding.target, summary: finding.check.summary }
                    }));
                }
            }
        }
        bySection.diagnostics = runDiagnostics.concat(bySection.diagnostics);
    }
    for (const section of selected) {
        if (sections[section] === 'available' && bySection[section].length === 0) {
            sections[section] = 'empty';
        }
    }
    return {
        status: snapshot.kind === 'summary' ? snapshot.summary.status : snapshot.record.status,
        startedAt: snapshot.kind === 'summary' ? snapshot.summary.startedAt : snapshot.record.startedAt,
        sections, entries: Object.values(bySection).flat()
    };
}
