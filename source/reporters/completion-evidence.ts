import { match, P } from 'ts-pattern';
import type { FailedCheck } from '../assertion-protocol/assertion-node-shape.ts';
import type { SerializedValue } from '../compare/serialized-value-shape.ts';
import type { CompletionEvidence, EvidenceOmission } from '../engine/completion-receipt.ts';
import { profileArtifactStorageLimitReason, type RunResult } from '../engine/run-result.ts';
import { hasAttachmentStorageOmission } from '../test-backbone/runtime-attachment.ts';
import type { ResourceCheckSnapshot } from '../resource-check-protocol.ts';

type ArtifactPayload = RunResult['artifacts'][number]['payload'];
type EvidenceArtifact = { readonly payload: ArtifactPayload; };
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

type DiagnosticErrorText = {
    readonly message: string;
    readonly name: string;
    readonly stack: string | null;
};

function hasTextOmission(error: DiagnosticErrorText): boolean {
    return [ error.name, error.message, error.stack ].some(function omitted(value) {
        return value?.includes('[serialization omitted:') === true;
    });
}

function hasIncompleteLocation(location: FailedCheck['sourceLocations'][number]): boolean {
    return typeof location !== 'function' && location.kind === 'unknown' && location.omission !== undefined;
}

function hasIncompleteOperands(check: FailedCheck): boolean {
    return check.diff?.kind === 'partial' || check.summary.includes('[serialization omitted:') ||
        check.sourceLocations.some(hasIncompleteLocation) || isTruncated(check.actual) || isTruncated(check.expected);
}

function hasIncompleteCheck(check: FailedCheck): boolean {
    if (hasIncompleteOperands(check)) {
        return true;
    }
    if (check.kind === 'foreign') {
        return hasTextOmission(check.error);
    }
    return check.kind === 'composite' && check.children.some(hasIncompleteCheck);
}

type EvidenceFailure = Extract<NonNullable<EvidenceOutcome>, { readonly kind: 'fail'; }>['failures'][number];

function hasIncompleteFailure(failure: EvidenceFailure): boolean {
    if (failure.kind === 'body-error' || failure.kind === 'cleanup-error') {
        return hasTextOmission(failure.error);
    }
    if (failure.kind === 'assertion') {
        return failure.checks.some(hasIncompleteCheck);
    }
    return failure.kind === 'resource-check' && failure.failures.some(function incompleteFinding(finding) {
        return hasIncompleteCheck(finding.check);
    });
}

function hasIncompleteOutcome(outcome: EvidenceOutcome): boolean {
    return outcome?.kind === 'fail' && outcome.failures.some(hasIncompleteFailure);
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

function isStorageLimitedProfile(entry: unknown): boolean {
    return match(entry)
        .with({ outcome: { reason: profileArtifactStorageLimitReason } }, function omitted() {
            return true;
        })
        .otherwise(function noOmission() {
            return false;
        });
}

function hasStorageOmission(artifact: EvidenceArtifact): boolean {
    const { payload } = artifact;
    if (payload.kind === 'captured-output') {
        return payload.omission !== undefined;
    }
    if (payload.kind === 'runtime-attachment') {
        return hasAttachmentStorageOmission(payload.content);
    }
    return match(payload)
        .with({ kind: 'adapter', facts: { profiles: P.array(P.unknown) } }, function storageLimited(report) {
            return report.facts.profiles.some(isStorageLimitedProfile);
        })
        .otherwise(function noOmission() {
            return false;
        });
}

function hasOmittedRunnerDiagnostics(error: RunResult['runnerErrors'][number]): boolean {
    return error.message.includes('[serialization omitted:') ||
        error.diagnostics.some(function isOmission(item) {
            return item.label === 'Serialization omission';
        });
}

function hasIncompleteTest(test: EvidenceResult['perTest'][number]): boolean {
    return hasIncompleteOutcome(test.outcome) || test.attempts?.some(function incompleteAttempt(attempt) {
        return hasIncompleteOutcome(attempt.outcome);
    }) === true;
}

function hasSerializationOmissions(result: EvidenceResult): boolean {
    return result.perTest.some(hasIncompleteTest) ||
        result.resourceChecks?.some(hasIncompleteResourceCheck) === true ||
        result.runnerErrors?.some(hasOmittedRunnerDiagnostics) === true;
}

function summarizeOmissions(result: EvidenceResult): EvidenceOmission[] {
    const omissions: EvidenceOmission[] = [];
    if (
        result.artifacts.some(function (artifact) {
            return !hasStorageOmission(artifact) && hasCaptureOmission(artifact);
        })
    ) {
        omissions.push('capture');
    }
    if (hasSerializationOmissions(result)) {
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
