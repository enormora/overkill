import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { FailedCheck } from '../assertion-protocol/assertion-node-shape.ts';
import { workIdentityKey } from '../test-backbone/identity.ts';
import type { DetailedInspectionRecord } from './merge-results-schema.ts';
import type { RunRecordTestFailure } from './run-record-outcomes.ts';
import {
    assignWorkOwner,
    describeEntry,
    hasSelection,
    identifyOwner,
    type InspectionCandidate,
    matchesOwner,
    usesDiagnosticPreview
} from './run-inspection-selection.ts';
import { describeFailure, describeFailurePreview, type InspectionFailure } from './run-inspection-failure.ts';
import type { HistoryInspectionQuery, RunInspectionSection } from './run-inspection-types.ts';

type Results = NonNullable<DetailedInspectionRecord['result']>;
type Work = Results['perTest'][number];
type Attempt = Work['attempts'][number];
type FailureSelection = {
    readonly owners: ReadonlySet<string>;
    readonly diagnostics: readonly InspectionCandidate[];
    readonly diffs: readonly InspectionCandidate[];
};

function readFailures(
    work: Work['workId'],
    attempt: Attempt,
    failures: readonly RunRecordTestFailure[],
    final: boolean
): Iterable<InspectionFailure> {
    const owner = assignWorkOwner(work, attempt.attempt.index);
    const original = final && attempt.outcome?.kind === 'fail' ? attempt.outcome.failures : [];
    return failures.flatMap(function describeOccurrence(failure, position) {
        if (isDeepStrictEqual(original[position], failure)) {
            return [];
        }

        const identity = JSON.stringify([ identifyOwner(owner), final, position ]);
        const key = createHash('sha256').update(identity).digest('hex');
        return { key, owner, failure, position, final };
    });
}

function* enumerateAttemptFailures(test: Work): Iterable<InspectionFailure> {
    for (const attempt of test.attempts) {
        if (attempt.outcome?.kind === 'fail') {
            yield* readFailures(test.workId, attempt, attempt.outcome.failures, false);
        }
    }
}

function* enumerateFailures(test: Work): Iterable<InspectionFailure> {
    yield* enumerateAttemptFailures(test);
    if (test.outcome?.kind === 'fail') {
        const last = test.attempts.at(-1) ?? test.attempts[0];
        yield* readFailures(test.workId, last, test.outcome.failures, true);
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
    if (failure.kind === 'resource-check') {
        return failure.failures.map(function selectCheck(finding) {
            return finding.check;
        });
    }
    return [];
}

function selectDifferences(failures: readonly InspectionFailure[]): readonly InspectionCandidate[] {
    return failures.flatMap(function selectChecks(entry) {
        return Array.from(enumerateChecks(findChecks(entry.failure)), function describeCheck(check) {
            const { actual, expected, diff, path, summary } = check;
            return describeEntry('diffs', {
                kind: 'diff',
                key: entry.key,
                owner: entry.owner,
                check: { actual, expected, diff, path, summary }
            });
        });
    });
}

function selectFailures(record: DetailedInspectionRecord, query: HistoryInspectionQuery): readonly InspectionFailure[] {
    return (record.result?.perTest ?? []).flatMap(function selectTestFailures(test) {
        return Array.from(enumerateFailures(test)).filter(function matchesFailure(entry) {
            const keyMatches = query.failures.length === 0 || query.failures.includes(entry.key);
            return keyMatches && matchesOwner(entry.owner, query);
        });
    });
}

export function selectFailureEvidence(
    record: DetailedInspectionRecord,
    query: HistoryInspectionQuery,
    sections: ReadonlySet<RunInspectionSection>
): FailureSelection {
    const failures = selectFailures(record, query);
    const owners = new Set(failures.map(function describeOwner(entry) {
        return identifyOwner(entry.owner);
    }));
    const diffs = sections.has('diffs') ? selectDifferences(failures) : [];
    if (!sections.has('diagnostics')) {
        return { owners, diffs, diagnostics: [] };
    }
    const diagnostics = usesDiagnosticPreview(query)
        ? describeFailurePreview(record, failures)
        : failures.map(function describeOccurrence(entry) {
            return describeFailure(entry, null);
        });
    return { owners, diffs, diagnostics };
}

function isVisible(verdict: string, preview: boolean): boolean {
    return !preview || verdict !== 'pass' && verdict !== 'skip';
}

function describeAttempts(test: Work, query: HistoryInspectionQuery, preview: boolean): readonly InspectionCandidate[] {
    return test.attempts.flatMap(function selectAttempt(attempt) {
        const owner = assignWorkOwner(test.workId, attempt.attempt.index);
        return isVisible(attempt.verdict, preview) && matchesOwner(owner, query)
            ? [ describeEntry('diagnostics', { kind: 'attempt', owner, verdict: attempt.verdict }) ]
            : [];
    });
}

function describeWork(
    record: DetailedInspectionRecord,
    query: HistoryInspectionQuery,
    preview: boolean
): readonly InspectionCandidate[] {
    const observed = new Map((record.result?.perTest ?? []).map(function recordVerdict(test) {
        return [ workIdentityKey(test.workId), test.verdict ] as const;
    }));
    return record.identities.flatMap(function selectWork(work) {
        const owner = assignWorkOwner(work, null);
        const verdict = observed.get(workIdentityKey(work)) ?? null;
        return matchesOwner(owner, query) && (verdict === null || isVisible(verdict, preview))
            ? [ describeEntry('diagnostics', { kind: 'work', owner, verdict }) ]
            : [];
    });
}

export function selectWorkDiagnostics(
    record: DetailedInspectionRecord,
    query: HistoryInspectionQuery
): readonly InspectionCandidate[] {
    if (query.failures.length > 0) {
        return [];
    }
    const preview = usesDiagnosticPreview(query) && !hasSelection(query);
    const work = query.attempts.length === 0 ? describeWork(record, query, preview) : [];
    const attempts = (record.result?.perTest ?? []).flatMap(function selectTestAttempts(test) {
        return describeAttempts(test, query, preview);
    });
    return [ ...work, ...attempts ];
}
