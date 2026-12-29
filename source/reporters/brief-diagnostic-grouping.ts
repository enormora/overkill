import { formatCaseId, type WorkId, workIdentityKey } from '../test-backbone/identity.ts';
import type { RunnerError, TestFailure } from '../engine/run-result.ts';
import type { ResourceCheckSnapshot } from '../resource-check-protocol.ts';
import { captureDiagnosticContent } from './brief-diagnostic-content.ts';
import { formatFailureSummary } from './failure-summary.ts';

type Finding = ResourceCheckSnapshot['failures'][number];
type FailureDiagnostic = { readonly kind: 'failure'; readonly failure: TestFailure; };
type ResourceDiagnostic = {
    readonly kind: 'resource-finding';
    readonly snapshot: ResourceCheckSnapshot;
    readonly finding: Finding;
};
type ErrorDiagnostic = { readonly kind: 'runner-error'; readonly error: RunnerError; };
type BriefDiagnostic = ErrorDiagnostic | FailureDiagnostic | ResourceDiagnostic;

type FailureMember = {
    readonly kind: 'failure';
    readonly work: WorkId;
    readonly attempt: number;
    readonly position: number;
    readonly final: boolean;
};
type ResourceMember = {
    readonly kind: 'resource-finding';
    readonly snapshot: ResourceCheckSnapshot;
    readonly position: number;
};
type ErrorMember = { readonly kind: 'runner-error'; readonly error: RunnerError; readonly position: number; };
type Member = ErrorMember | FailureMember | ResourceMember;

type Group = {
    readonly label: string;
    readonly members: readonly string[];
    readonly occurrences: number;
};

export type BriefDiagnosticGrouping = {
    readonly observe: (diagnostic: BriefDiagnostic, member: Member) => 'render' | 'suppress';
    readonly summaries: () => Iterable<Group>;
};

const groupingBudget = 1_048_576;
const groupCost = 256;
const memberCost = 64;
const memberLimit = 3;
const memberBytes = 512;
const labelLength = 100;

const bytesPerCodeUnit = 2;

function runnerErrorScope(error: RunnerError): string {
    if (error.attributedToWork !== null && error.attributedToWork !== undefined) {
        return workIdentityKey(error.attributedToWork);
    }
    return error.attributedTo === null ? 'run' : formatCaseId(error.attributedTo);
}

function describeMember(member: Member): string {
    if (member.kind === 'failure') {
        const { work, attempt, final, position } = member;
        return `${workIdentityKey(work)} attempt ${attempt}${final ? ' final' : ''} failure ${position}`;
    }
    if (member.kind === 'runner-error') {
        const { error, position } = member;
        const attempt = error.attributedToAttempt === null ? '' : ` attempt ${error.attributedToAttempt.index}`;
        return `${runnerErrorScope(error)}${attempt} runner error ${position}`;
    }
    const { snapshot, position } = member;
    return `run resource ${snapshot.resource} owner ${snapshot.owner.id} ` +
        `revision ${snapshot.revision} finding ${position}`;
}

function failureContent(failure: TestFailure): unknown {
    if (failure.kind === 'hedged-duplicate-conflict') {
        return null;
    }
    if (failure.kind === 'resource-check') {
        return [ failure.kind, failure.resource, failure.owner.scope, failure.failures ];
    }
    return failure;
}

function diagnosticContent(diagnostic: BriefDiagnostic): unknown {
    if (diagnostic.kind === 'runner-error') {
        const { subtype, message, cause, diagnostics } = diagnostic.error;
        return [ diagnostic.kind, subtype, message, cause, diagnostics ];
    }
    if (diagnostic.kind === 'resource-finding') {
        const { snapshot, finding } = diagnostic;
        return snapshot.status.kind === 'complete'
            ? [ diagnostic.kind, snapshot.resource, snapshot.owner.scope, finding ]
            : null;
    }
    return failureContent(diagnostic.failure);
}

function diagnosticLabel(diagnostic: BriefDiagnostic): string {
    if (diagnostic.kind === 'failure') {
        return formatFailureSummary(diagnostic.failure);
    }
    return diagnostic.kind === 'runner-error' ? diagnostic.error.message : diagnostic.finding.check.summary;
}

export function createBriefDiagnosticGrouping(): BriefDiagnosticGrouping {
    const groups = new Map<string, Group>();
    let remaining = groupingBudget;

    function retainMember(group: Group, member: Member): readonly string[] {
        if (group.members.length >= memberLimit || remaining < memberCost) {
            return group.members;
        }
        const reference = describeMember(member).replaceAll(/\p{Cc}/gu, function escapeControl(character) {
            return JSON.stringify(character).slice(1, -1);
        });
        const cost = reference.length * bytesPerCodeUnit + memberCost;
        if (cost > remaining || Buffer.byteLength(reference) > memberBytes) {
            return group.members;
        }
        remaining -= cost;
        return [ ...group.members, reference ];
    }

    function admitGroup(key: string, diagnostic: BriefDiagnostic, member: Member): void {
        const label = diagnosticLabel(diagnostic).slice(0, labelLength).replaceAll(/\p{Cc}/gu, ' ');
        const cost = (key.length + label.length) * bytesPerCodeUnit + groupCost;
        if (cost <= remaining) {
            const group = { label, members: [], occurrences: 1 };
            remaining -= cost;
            groups.set(key, { ...group, members: retainMember(group, member) });
        }
    }

    function* summaries(): Iterable<Group> {
        for (const { label, members, occurrences } of groups.values()) {
            if (occurrences > 1) {
                yield { label, members, occurrences };
            }
        }
    }

    return {
        observe(diagnostic, member) {
            const content = diagnosticContent(diagnostic);
            const key = content === null ? null : captureDiagnosticContent(content, groupingBudget);
            if (key === null) {
                return 'render';
            }
            const group = groups.get(key);
            if (group === undefined) {
                admitGroup(key, diagnostic, member);
                return 'render';
            }
            groups.set(key, { ...group, occurrences: group.occurrences + 1, members: retainMember(group, member) });
            return 'suppress';
        },
        summaries
    };
}

type DetailAvailability = 'retained' | 'unavailable' | 'unconfirmed';

function describeDetail(detail: DetailAvailability, runId: string | null): string {
    if (detail === 'unavailable') {
        return 'Full diagnostic membership is unavailable in retained evidence.';
    }
    const reference = runId === null ? 'the run ID' : JSON.stringify(runId);
    return detail === 'retained'
        ? `Full diagnostic membership is available through inspectRun for ${reference}.`
        : `Full diagnostic membership requires a retained detailed record for ${reference}.`;
}

export function* briefGroupLines(
    groups: BriefDiagnosticGrouping,
    detail: DetailAvailability,
    runId: string | null
): Iterable<string> {
    let omittedMembers = false;
    for (const { label, members, occurrences } of groups.summaries()) {
        const omitted = occurrences - members.length;
        omittedMembers = omittedMembers || omitted > 0;
        const references = members.length === 0 ? '' : ` members=${members.join('; ')}`;
        yield `Repeated diagnostic: ${label} occurrences=${occurrences} omitted-members=${omitted}${references}`;
    }
    if (omittedMembers) {
        yield describeDetail(detail, runId);
    }
}
