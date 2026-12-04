import { createReportingContext } from '../engine/reporting-context.ts';
import { briefFailureExcerpt } from '../reporters/brief-failure-excerpt.ts';
import { briefGroupLines, createBriefDiagnosticGrouping } from '../reporters/brief-diagnostic-grouping.ts';
import { primaryFailureSourceLocation } from '../reporters/failure-location.ts';
import { formatFailureSummary } from '../reporters/failure-summary.ts';
import type { DetailedInspectionRecord } from './merge-results-schema.ts';
import type { RunRecordTestFailure } from './run-record-outcomes.ts';
import type { InspectionCandidate, WorkOwner } from './run-inspection-selection.ts';

export type InspectionFailure = {
    readonly owner: WorkOwner;
    readonly key: string;
    readonly position: number;
    readonly final: boolean;
    readonly failure: RunRecordTestFailure;
};
export function describeFailure(
    entry: InspectionFailure,
    preview: InspectionCandidate['preview']
): InspectionCandidate {
    const { failure, key, owner } = entry;
    return {
        section: 'diagnostics',
        key,
        preview,
        resolve: null,
        read() {
            return {
                kind: 'failure',
                key,
                owner,
                failureKind: failure.kind,
                summary: formatFailureSummary(failure),
                location: primaryFailureSourceLocation(failure),
                evidence: failure.kind === 'assertion' || failure.kind === 'resource-check' ? null : failure
            };
        }
    };
}

export function describeFailurePreview(
    record: DetailedInspectionRecord,
    failures: readonly InspectionFailure[]
): readonly InspectionCandidate[] {
    const groups = createBriefDiagnosticGrouping();
    const context = createReportingContext({
        projectRoot: record.facts?.environment.projectRoot ?? null,
        ...record.facts === null ? {} : { failureArtifacts: record.facts.execution.failureArtifacts }
    });
    return failures.map(function describeMember(entry, index) {
        const { failure, owner, position, final } = entry;
        const repeated = groups.observe({ kind: 'failure', failure }, {
            kind: 'failure',
            work: owner.work,
            attempt: owner.attempt ?? 0,
            position,
            final
        }) === 'suppress';
        return describeFailure(entry, function preview() {
            const totals = index === 0 ? Array.from(briefGroupLines(groups, 'retained', record.id)) : [];
            const detail = repeated ? [ 'Repeated diagnostic member' ] : briefFailureExcerpt(failure, context);
            return [ ...totals, ...detail ];
        });
    });
}
