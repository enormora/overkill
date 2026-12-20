import type { Except } from 'type-fest';
import { describeRunCompletion } from '../engine/run-result.ts';
import {
    projectCompletionReceipt,
    type CompletionFacts,
    type CompletionReceipt
} from '../engine/completion-receipt.ts';
import { describeCompletionEvidence } from '../reporters/completion-evidence.ts';
import { selectAttachments } from './run-inspection-attachments.ts';
import { selectFailureEvidence, selectWorkDiagnostics } from './run-inspection-diagnostics.ts';
import type { InspectionSnapshot } from './run-inspection-snapshot.ts';
import {
    assignWorkOwner,
    describeEntry,
    type InspectionCandidate,
    matchesFailureOwner,
    matchesOwner,
    runOwner
} from './run-inspection-selection.ts';
import {
    type HistoryInspectionQuery,
    type RunInspection,
    type RunInspectionEntry,
    type RunInspectionEvidenceState,
    type RunInspectionOwner,
    type RunInspectionSection,
    runInspectionSections
} from './run-inspection-types.ts';

type StoredRecord = Exclude<InspectionSnapshot, { readonly kind: 'summary'; }>['record'];
type RecordedResult = NonNullable<StoredRecord['result']>;
type RunnerError = Extract<RunInspectionEntry, { readonly kind: 'runner-error'; }>['error'];
type CandidatesBySection = Readonly<Record<RunInspectionSection, readonly InspectionCandidate[]>>;
type SectionStates = Readonly<Record<RunInspectionSection, RunInspectionEvidenceState>>;

type SelectedEvidence = {
    readonly sections: SectionStates;
    readonly entries: readonly InspectionCandidate[];
};

export type InspectionHeader = Except<
    Exclude<RunInspection, { readonly kind: 'unavailable'; }>,
    'entries' | 'nextCursor' | 'omittedMatches'
>;

function describeErrorOwner(error: RunnerError): RunInspectionOwner {
    const attempt = error.attributedToAttempt?.index ?? null;
    if (error.attributedToWork !== null && error.attributedToWork !== undefined) {
        return assignWorkOwner(error.attributedToWork, attempt);
    }
    return error.attributedTo === null ? runOwner : { kind: 'case', case: error.attributedTo, attempt };
}

function selectRunnerErrors(
    result: RecordedResult,
    query: HistoryInspectionQuery,
    failures: ReadonlySet<string>
): readonly InspectionCandidate[] {
    return result.runnerErrors.flatMap(function selectError(error) {
        const owner = describeErrorOwner(error);
        const matchesFailure = query.failures.length === 0 || owner.kind === 'run' ||
            matchesFailureOwner(owner, failures);
        return matchesFailure && matchesOwner(owner, query)
            ? [ describeEntry('diagnostics', {
                kind: 'runner-error',
                owner,
                error
            }) ]
            : [];
    });
}

function describeResourceFindings(result: RecordedResult): readonly InspectionCandidate[] {
    return result.resourceChecks.flatMap(function projectCheck(check) {
        if (check.interval.kind !== 'lifetime') {
            return [];
        }
        return check.failures.map(function projectFinding(finding) {
            return describeEntry('diagnostics', {
                kind: 'resource-finding',
                resource: check.resource,
                finding: { target: finding.target, summary: finding.check.summary }
            });
        });
    });
}

function describeRunDiagnostics(
    result: RecordedResult | null,
    query: HistoryInspectionQuery,
    failures: ReadonlySet<string>
): readonly InspectionCandidate[] {
    if (result === null) {
        return [];
    }
    return [ ...selectRunnerErrors(result, query, failures), ...describeResourceFindings(result) ];
}

function describeRecordFacts(record: StoredRecord): readonly InspectionCandidate[] {
    const provenance = record.kind === 'single' && record.origin !== null ? [ record.origin ] : record.origins;
    const facts = Object.entries({ origins: provenance, ...record.facts }).map(function projectFact([ name, value ]) {
        return describeEntry('facts', { kind: 'facts', name, value });
    });
    if (record.kind === 'merged' && Object.hasOwn(record, 'lineage')) {
        const value: unknown = Reflect.get(record, 'lineage');
        return [ describeEntry('facts', { kind: 'facts', name: 'lineage', value }), ...facts ];
    }
    return facts;
}

export function describeDetailAvailability(snapshot: InspectionSnapshot): InspectionHeader['detailAvailability'] {
    if (snapshot.kind === 'detailed') {
        return 'available';
    }
    return snapshot.kind === 'compact' ? snapshot.detailAvailability : 'unavailable';
}

function describeRetainedFinalWork(
    result: RecordedResult,
    hasPlan: boolean,
    execution: CompletionReceipt['execution']
): RecordedResult['perTest'] | null {
    if (result.perTest.length > 0) {
        return result.perTest;
    }
    if (describeRunCompletion(result.runnerErrors, 'unknown') === 'not-started') {
        return null;
    }
    return hasPlan || execution === 'completed' && result.runnerErrors.length === 0 ? result.perTest : null;
}

function describeRetainedOutcome(
    result: RecordedResult | null,
    hasPlan: boolean,
    execution: CompletionReceipt['execution']
): Pick<CompletionFacts, 'finalWork' | 'resultStatus' | 'runnerErrors'> {
    return result === null
        ? { finalWork: null, resultStatus: null, runnerErrors: null }
        : {
            finalWork: describeRetainedFinalWork(result, hasPlan, execution),
            resultStatus: result.status,
            runnerErrors: result.runnerErrors.length
        };
}

function describeRecordSelection(record: StoredRecord): StoredRecord['identities'] {
    return record.facts === null && record.identities?.length === 0 ? null : record.identities;
}

function describeHistoricalEvidence(
    snapshot: Exclude<InspectionSnapshot, { readonly kind: 'summary'; }>,
    detail: CompletionReceipt['evidence']['detail']
): CompletionReceipt['evidence'] {
    if (snapshot.kind === 'detailed') {
        return describeCompletionEvidence(snapshot.record.result, detail, false);
    }
    const evidence = describeCompletionEvidence(null, detail, false);
    return snapshot.record.result?.storageLimited === true && !evidence.omissions.includes('storage')
        ? { ...evidence, omissions: [ ...evidence.omissions, 'storage' ] }
        : evidence;
}

function describeHistoricalReceipt(snapshot: InspectionSnapshot): CompletionReceipt {
    const detail = describeDetailAvailability(snapshot);
    if (snapshot.kind === 'summary') {
        return projectCompletionReceipt({
            selection: null,
            finalWork: null,
            execution: snapshot.summary.status === 'interrupted' ? 'interrupted' : 'completed',
            resultStatus: null,
            runnerErrors: null,
            evidence: describeCompletionEvidence(null, detail, false)
        });
    }
    const { record } = snapshot;
    const selection = describeRecordSelection(record);
    const execution = describeRunCompletion(record.result?.runnerErrors ?? [], record.status);
    return projectCompletionReceipt({
        selection,
        execution,
        ...describeRetainedOutcome(record.result, selection !== null, execution),
        evidence: describeHistoricalEvidence(snapshot, detail)
    });
}

function describeSummary(snapshot: InspectionSnapshot): InspectionCandidate {
    const value = snapshot.kind === 'summary' ? snapshot.summary : snapshot.record.result?.summary ?? null;
    return describeEntry('summary', { kind: 'summary', value, receipt: describeHistoricalReceipt(snapshot) });
}

type EvidenceQuery = {
    readonly directory: string;
    readonly query: HistoryInspectionQuery;
    readonly sections: ReadonlySet<RunInspectionSection>;
};

function selectDiagnostics(
    snapshot: InspectionSnapshot,
    input: EvidenceQuery,
    failures: ReadonlySet<string>
): readonly InspectionCandidate[] {
    if (!input.sections.has('diagnostics') || snapshot.kind === 'summary') {
        return [];
    }
    const run = describeRunDiagnostics(snapshot.record.result, input.query, failures);
    return snapshot.kind === 'detailed' ? [ ...run, ...selectWorkDiagnostics(snapshot.record, input.query) ] : run;
}

type DetailedCandidates = {
    readonly owners: ReadonlySet<string>;
    readonly diagnostics: readonly InspectionCandidate[];
    readonly diffs: readonly InspectionCandidate[];
    readonly attachments: readonly InspectionCandidate[];
};

function selectDetailed(snapshot: InspectionSnapshot, input: EvidenceQuery): DetailedCandidates {
    if (snapshot.kind !== 'detailed') {
        return { owners: new Set<string>(), diagnostics: [], diffs: [], attachments: [] };
    }
    const { directory, query, sections } = input;
    const failure = selectFailureEvidence(snapshot.record, query, sections);
    const attachments = selectAttachments({ directory, record: snapshot.record }, query, sections, failure.owners);
    return { ...failure, attachments };
}

function selectFacts(
    snapshot: InspectionSnapshot,
    sections: ReadonlySet<RunInspectionSection>
): readonly InspectionCandidate[] {
    return sections.has('facts') && snapshot.kind !== 'summary' ? describeRecordFacts(snapshot.record) : [];
}

function selectEvidence(snapshot: InspectionSnapshot, input: EvidenceQuery): CandidatesBySection {
    const { sections } = input;
    const { owners, diagnostics, diffs, attachments } = selectDetailed(snapshot, input);
    return {
        summary: sections.has('summary') ? [ describeSummary(snapshot) ] : [],
        facts: selectFacts(snapshot, sections),
        diagnostics: [ ...selectDiagnostics(snapshot, input, owners), ...diagnostics ],
        diffs,
        output: attachments.filter(function isOutput(entry) {
            return entry.section === 'output';
        }),
        artifacts: attachments.filter(function isArtifact(entry) {
            return entry.section === 'artifacts';
        })
    };
}

function describeRecordedAvailability(
    value: unknown,
    fallback: RunInspectionEvidenceState
): RunInspectionEvidenceState {
    return value === null || value === undefined ? fallback : 'available';
}

function describeAvailability(snapshot: InspectionSnapshot): SectionStates {
    const fallback = snapshot.kind === 'detailed' ? 'not-recorded' : describeDetailAvailability(snapshot);
    const record = snapshot.kind === 'summary' ? null : snapshot.record;
    const facts = describeRecordedAvailability(record?.facts, fallback);
    const diagnostics = describeRecordedAvailability(record?.result, fallback);
    const details = snapshot.kind === 'detailed' ? diagnostics : fallback;
    return { summary: 'available', facts, diagnostics, diffs: details, output: details, artifacts: details };
}

function describeSection(
    section: RunInspectionSection,
    evidence: CandidatesBySection,
    availability: SectionStates,
    sections: ReadonlySet<RunInspectionSection>
): RunInspectionEvidenceState {
    if (!sections.has(section)) {
        return 'query-excluded';
    }
    const state = availability[section];
    return state === 'available' && evidence[section].length === 0 ? 'empty' : state;
}

export function enumerateRunEvidence(
    directory: string,
    snapshot: InspectionSnapshot,
    query: HistoryInspectionQuery
): SelectedEvidence {
    const sections = new Set<RunInspectionSection>(
        query.sections.length === 0 ? [ 'summary', 'diagnostics' ] : query.sections
    );
    const evidence = selectEvidence(snapshot, { directory, query, sections });
    const availability = describeAvailability(snapshot);
    const states: Record<RunInspectionSection, RunInspectionEvidenceState> = { ...availability };
    for (const section of runInspectionSections) {
        states[section] = describeSection(section, evidence, availability, sections);
    }
    return {
        sections: states,
        entries: runInspectionSections.flatMap(function projectSection(section) {
            return evidence[section];
        })
    };
}
