import { match, P } from 'ts-pattern';
import type { FailedCheck } from '../assertion-protocol/assertion-node-shape.ts';
import type { SerializedValue } from '../compare/serialized-value.ts';
import { profileArtifactStorageLimitReason } from '../engine/benchmark-profiling.ts';
import type { CompletionEvidence, EvidenceOmission } from '../engine/completion-receipt.ts';
import type { RunResult } from '../engine/run-result.ts';
import type { ResourceCheckSnapshot } from '../resource-check-protocol.ts';

type ArtifactPayload = RunResult['artifacts'][number]['payload'];
type EvidenceArtifact = { readonly payload: ArtifactPayload | Pick<ArtifactPayload, 'kind'>; };
type EvidenceOutcome = RunResult['perTest'][number]['outcome'];
type EvidenceResult = {
    readonly artifacts: readonly EvidenceArtifact[];
    readonly perTest: readonly { readonly outcome: EvidenceOutcome; }[];
    readonly resourceChecks: RunResult['resourceChecks'] | undefined;
};

function isTruncated(value: SerializedValue): boolean {
    return match(value)
        .with({ kind: P.union('opaque', 'unavailable') }, function omitted() {
            return true;
        })
        .with({ truncation: P.not(null) }, function omitted() {
            return true;
        })
        .with({ kind: P.union('array', 'object', 'error') }, function limitedEntries(container) {
            return container.entries.some(function omittedEntry(entry) {
                return isTruncated(entry.value);
            });
        })
        .with({ kind: 'set' }, function limitedSet(container) {
            return container.values.some(isTruncated);
        })
        .with({ kind: 'map' }, function limitedMap(container) {
            return container.entries.some(function omittedEntry(entry) {
                return isTruncated(entry.key) || isTruncated(entry.value);
            });
        })
        .otherwise(function noOmission() {
            return false;
        });
}

function hasIncompleteCheck(check: FailedCheck): boolean {
    return isTruncated(check.actual) || isTruncated(check.expected) ||
        check.kind === 'composite' && check.children.some(hasIncompleteCheck);
}

function hasIncompleteOutcome(test: EvidenceResult['perTest'][number]): boolean {
    const { outcome } = test;
    return outcome?.kind === 'fail' && outcome.failures.some(function incompleteFailure(failure) {
        return failure.kind === 'assertion' && failure.checks.some(hasIncompleteCheck) ||
            failure.kind === 'resource-check' && failure.failures.some(function incompleteFinding(finding) {
                return hasIncompleteCheck(finding.check);
            });
    });
}

function hasIncompleteResourceCheck(check: ResourceCheckSnapshot): boolean {
    return check.failures.some(function incompleteFinding(finding) {
        return hasIncompleteCheck(finding.check);
    });
}

function hasCaptureOmission(artifact: EvidenceArtifact): boolean {
    return match(artifact.payload)
        .with(
            { kind: 'captured-output', truncated: true },
            { kind: 'runtime-attachment', content: { kind: 'omitted' } },
            { kind: 'runtime-attachment', content: { completion: { kind: P.union('incomplete', 'truncated') } } },
            function omitted() {
                return true;
            }
        )
        .otherwise(function noOmission() {
            return false;
        });
}

function hasStorageOmission(artifact: EvidenceArtifact): boolean {
    return match(artifact.payload)
        .with({ kind: 'adapter', facts: { profiles: P.array(P.unknown) } }, function storageLimited(report) {
            return report.facts.profiles.some(function isStorageLimited(entry) {
                return match(entry)
                    .with({ outcome: { reason: profileArtifactStorageLimitReason } }, function omitted() {
                        return true;
                    })
                    .otherwise(function noOmission() {
                        return false;
                    });
            });
        })
        .otherwise(function noOmission() {
            return false;
        });
}

function summarizeOmissions(result: EvidenceResult): EvidenceOmission[] {
    const omissions: EvidenceOmission[] = [];
    if (result.artifacts.some(hasCaptureOmission)) {
        omissions.push('capture');
    }
    if (result.perTest.some(hasIncompleteOutcome) || result.resourceChecks?.some(hasIncompleteResourceCheck) === true) {
        omissions.push('serialization');
    }
    return omissions;
}

export function describeCompletionEvidence(
    result: EvidenceResult | null,
    detail: CompletionEvidence['detail'],
    renderedWithOmissions: boolean
): CompletionEvidence {
    const omissions = result === null ? [] : summarizeOmissions(result);
    if (detail === 'pruned' || result?.artifacts.some(hasStorageOmission) === true) {
        omissions.push('storage');
    }
    if (renderedWithOmissions) {
        omissions.push('rendering');
    }
    return { detail, omissions };
}
