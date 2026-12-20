import { isDeepStrictEqual } from 'node:util';
import { type FailureFollowUp, profileArtifactStorageLimitReason } from '../engine/run-result.ts';
import type { DetailedInspectionRecord } from './merge-results-schema.ts';
import { decodeBenchmarkProfileReport } from './benchmark-profile-report.ts';
import { inspectFailureFollowUp } from './retained-failure-follow-up.ts';
import { describeEvidenceLocation, listArtifactTargets } from './inspection-artifact-targets.ts';
import { inspectRunArtifacts } from './run-inspection-artifacts.ts';
import {
    assignWorkOwner,
    describeEntry,
    type InspectionCandidate,
    matchesFailureOwner,
    matchesOwner,
    runOwner
} from './run-inspection-selection.ts';
import type {
    RunInspectionArtifact,
    HistoryInspectionQuery,
    RunInspectionOwner,
    RunInspectionSection
} from './run-inspection-types.ts';
import type { RunRecordArtifact } from './run-record-outcomes.ts';

type ArtifactContext = { readonly directory: string; readonly record: DetailedInspectionRecord; };
type AttachmentContent = Extract<RunRecordArtifact['payload'], { readonly kind: 'runtime-attachment'; }>['content'];

function identifyArtifactOwner(artifact: RunRecordArtifact): RunInspectionOwner {
    const { id } = artifact;
    if (id.scope.kind === 'run') {
        return runOwner;
    }
    const { runtimes, workload, familyVariant } = id;
    return assignWorkOwner({ case: id.scope.case, runtimes, workload, familyVariant }, id.attempt?.index ?? null);
}

function describeAttachmentOmission(content: AttachmentContent): string | null {
    if (content.kind === 'omitted') {
        return content.reason;
    }
    if (content.kind === 'json' || content.completion.kind === 'complete') {
        return null;
    }
    return content.completion.reason;
}

function describeArtifactOmission(payload: RunRecordArtifact['payload']): string | null {
    if (payload.kind === 'runtime-attachment') {
        return describeAttachmentOmission(payload.content);
    }
    if (payload.kind === 'captured-output' && payload.omission !== undefined) {
        return payload.omission;
    }
    const completeness: unknown = Reflect.get(payload, 'completeness');
    return typeof completeness === 'string' && completeness !== 'complete' ? completeness : null;
}

function describeArtifactReference(
    context: ArtifactContext,
    artifact: RunRecordArtifact,
    ordinal: number,
    owner: RunInspectionOwner
): InspectionCandidate {
    const reference = {
        kind: 'artifact' as const,
        owner,
        id: artifact.id,
        availability: 'not-recorded' as const,
        omission: describeArtifactOmission(artifact.payload),
        files: listArtifactTargets(artifact).map(function describeTarget(target) {
            return {
                path: target.path,
                location: describeEvidenceLocation(target.path, context.record.version),
                availability: 'unavailable' as const
            };
        })
    };
    return {
        ...describeEntry('artifacts', reference),
        async resolve() {
            const [ inspected ] = await inspectRunArtifacts(context.directory, context.record, [ {
                artifact,
                ordinal
            } ]);
            return {
                ...reference,
                availability: inspected?.availability ?? 'unavailable',
                files: inspected?.files ?? []
            };
        }
    };
}

function selectArtifact(
    owner: RunInspectionOwner,
    query: HistoryInspectionQuery,
    failures: ReadonlySet<string>
): boolean {
    if (query.failures.length > 0) {
        return matchesFailureOwner(owner, failures);
    }
    if (owner.kind === 'run') {
        return query.work.length + query.attempts.length === 0;
    }
    return matchesOwner(owner, query);
}

function selectProfileOmissions(
    payload: RunRecordArtifact['payload'],
    query: HistoryInspectionQuery
): readonly InspectionCandidate[] {
    const report = decodeBenchmarkProfileReport(payload);
    return (report?.profiles ?? []).flatMap(function projectOmission({ work, kind, outcome }) {
        if (outcome.status === 'captured' || !matchesOwner(assignWorkOwner(work, null), query)) {
            return [];
        }
        const storageLimited = outcome.status === 'incomplete' && outcome.path === null &&
            outcome.reason === profileArtifactStorageLimitReason;
        return [ describeEntry('artifacts', {
            kind: 'benchmark-profile-omission',
            work,
            profile: kind,
            status: outcome.status,
            cause: storageLimited ? 'storage-limit' : 'other',
            reason: outcome.reason
        }) ];
    });
}

function describeReference(
    context: ArtifactContext,
    sections: ReadonlySet<RunInspectionSection>,
    artifact: RunRecordArtifact,
    ordinal: number
): readonly InspectionCandidate[] {
    const owner = identifyArtifactOwner(artifact);
    if (artifact.payload.kind === 'captured-output') {
        return sections.has('output')
            ? [ describeEntry('output', { kind: 'output', owner, value: artifact.payload }) ]
            : [];
    }
    return sections.has('artifacts') ? [ describeArtifactReference(context, artifact, ordinal, owner) ] : [];
}

async function findWitnessReferences(
    context: ArtifactContext,
    followUp: FailureFollowUp
): Promise<readonly RunInspectionArtifact[]> {
    const { action } = followUp;
    if (action.kind !== 'replay-witness') {
        return [];
    }
    const artifacts = context.record.result?.artifacts ?? [];
    const ordinal = artifacts.findIndex(function isWitness(artifact) {
        return isDeepStrictEqual(artifact.id, action.artifact);
    });
    const artifact = artifacts[ordinal];
    return artifact === undefined ? [] : await inspectRunArtifacts(context.directory, context.record, [
        { artifact, ordinal }
    ]);
}

function hasCurrentFollowUpRoot(followUp: FailureFollowUp, root: string | null): boolean {
    const { action } = followUp;
    return action.kind === 'unavailable' || root !== null && root === action.cwd;
}

function describeFollowUp(
    context: ArtifactContext,
    followUp: FailureFollowUp,
    root: string | null
): InspectionCandidate {
    return {
        ...describeEntry('artifacts', { kind: 'follow-up', value: followUp }),
        async resolve() {
            if (!hasCurrentFollowUpRoot(followUp, root)) {
                return {
                    kind: 'follow-up',
                    value: { ...followUp, action: { kind: 'unavailable', reason: 'missing-context', scope: null } }
                };
            }
            const references = await findWitnessReferences(context, followUp);
            const [ value ] = await inspectFailureFollowUp(
                [ followUp ],
                { perTest: context.record.result?.perTest ?? [] },
                references,
                { validation: 'metadata', directory: context.directory }
            );
            return {
                kind: 'follow-up',
                value: value ?? { ...followUp, action: { kind: 'unavailable', reason: 'missing-context', scope: null } }
            };
        }
    };
}

export function selectAttachments(
    context: ArtifactContext,
    query: HistoryInspectionQuery,
    sections: ReadonlySet<RunInspectionSection>,
    failures: ReadonlySet<string>
): readonly InspectionCandidate[] {
    const artifacts = (context.record.result?.artifacts ?? []).flatMap(function projectArtifact(artifact, ordinal) {
        const references = selectArtifact(identifyArtifactOwner(artifact), query, failures)
            ? describeReference(context, sections, artifact, ordinal)
            : [];
        return sections.has('artifacts') && query.attempts.length === 0 && query.failures.length === 0
            ? [ ...references, ...selectProfileOmissions(artifact.payload, query) ]
            : references;
    });
    if (!sections.has('artifacts')) {
        return artifacts;
    }
    const followUp = context.record.failureFollowUp.flatMap(function projectFollowUp(entry) {
        const owner = assignWorkOwner(entry.workId, entry.attempt.index);
        return selectArtifact(owner, query, failures)
            ? [ describeFollowUp(context, entry, query.projectRoot ?? null) ]
            : [];
    });
    return [ ...artifacts, ...followUp ];
}
