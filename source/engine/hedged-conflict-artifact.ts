import type { NonEmptyReadonlyArray } from '../assertion-protocol/assertion-node-shape.ts';
import type { WorkId } from '../test-backbone/identity.ts';
import type { RunArtifactId } from '../test-backbone/run-artifact-id.ts';
import type { RuntimeAttachmentArtifact } from '../test-backbone/runtime-attachment.ts';
import type { TestAttemptResult, TestOutcome, TestVerdict } from '../test-backbone/test-result.ts';

export type HedgedConflictEvidence = {
    readonly attachments: readonly RuntimeAttachmentArtifact[];
    readonly attempts: NonEmptyReadonlyArray<TestAttemptResult>;
    readonly outcome: TestOutcome | null;
    readonly verdict: TestVerdict;
};

export type HedgedConflictArtifactPayload = {
    readonly authoritative: HedgedConflictEvidence;
    readonly conflicting: HedgedConflictEvidence;
    readonly kind: 'hedged-conflict';
    readonly work: WorkId;
};

export type HedgedConflictArtifact = {
    readonly id: RunArtifactId & { readonly subtype: 'hedged-conflict'; };
    readonly payload: HedgedConflictArtifactPayload;
    readonly source: 'native';
};
