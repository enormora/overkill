import { match, P } from 'ts-pattern';
import type { FailedCheck } from '../assertion-protocol/assertion-node-shape.ts';
import type { SerializedValue } from '../compare/serialized-value.ts';
import type { CompletionEvidence, EvidenceOmission } from '../engine/completion-receipt.ts';
import { profileArtifactStorageLimitReason, type RunResult } from '../engine/run-result.ts';
import type { ResourceCheckSnapshot } from '../resource-check-protocol.ts';

type ArtifactPayload = RunResult['artifacts'][number]['payload'];
type EvidenceArtifact = { readonly payload: ArtifactPayload | Pick<ArtifactPayload, 'kind'>; };
type EvidenceOutcome = RunResult['perTest'][number]['outcome'];
type EvidenceResult = {
    readonly artifacts: readonly EvidenceArtifact[];
    readonly perTest: readonly {
        readonly outcome: EvidenceOutcome;
        readonly attempts?: readonly { readonly outcome: EvidenceOutcome; }[];
    }[];
    readonly runnerErrors?: RunResult['runnerErrors'];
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

function hasTextOmission(error: { readonly message: string; readonly name: string; readonly stack: string | null; }): boolean {
    return [ error.name, error.message, error.stack ].some(value => value?.includes('[serialization omitted:') === true);
}

function hasIncompleteCheck(check: FailedCheck): boolean {
    return check.diff?.kind === 'partial' || check.summary.includes('[serialization omitted:') ||
        check.sourceLocations.some(location => typeof location !== 'function' && location.kind === 'unknown' &&
            location.omission !== undefined) || isTruncated(check.actual) || isTruncated(check.expected) ||
        check.kind === 'foreign' && hasTextOmission(check.error) ||
        check.kind === 'composite' && check.children.some(hasIncompleteCheck);
}

function hasIncompleteOutcome(outcome: EvidenceOutcome): boolean {
    return outcome?.kind === 'fail' && outcome.failures.some(function incompleteFailure(failure) {
        return (failure.kind === 'body-error' || failure.kind === 'cleanup-error') && hasTextOmission(failure.error) ||
            failure.kind === 'assertion' && failure.checks.some(hasIncompleteCheck) ||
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
    if (result.perTest.some(test => hasIncompleteOutcome(test.outcome) ||
        test.attempts?.some(attempt => hasIncompleteOutcome(attempt.outcome)) === true) ||
        result.resourceChecks?.some(hasIncompleteResourceCheck) === true ||
        result.runnerErrors?.some(error => error.message.includes('[serialization omitted:') ||
            error.diagnostics.some(item => item.label === 'Serialization omission')) === true) {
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
