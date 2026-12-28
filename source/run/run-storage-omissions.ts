import type { RunArtifact, RunResult } from '../engine/run-result.ts';
import type { CapturedOutputArtifact } from '../engine/run-artifact.ts';
import type { RuntimeAttachmentArtifact } from '../test-backbone/runtime-attachment.ts';

function isCapturedOutput(artifact: RunArtifact): artifact is CapturedOutputArtifact {
    return artifact.payload.kind === 'captured-output';
}

function isRuntimeAttachment(artifact: RunArtifact): artifact is RuntimeAttachmentArtifact {
    return artifact.payload.kind === 'runtime-attachment';
}

function omitCapturedOutput(artifact: CapturedOutputArtifact): CapturedOutputArtifact {
    if (artifact.id.subtype === 'witness' || artifact.payload.byteLength === 0) {
        return artifact;
    }
    return {
        ...artifact,
        payload: { ...artifact.payload, byteLength: 0, text: '', omission: 'storage-limit', truncated: true }
    };
}

function omitInlineAttachment(artifact: RuntimeAttachmentArtifact): RuntimeAttachmentArtifact {
    const { content } = artifact.payload;
    if (
        artifact.id.subtype === 'witness' || content.kind !== 'text' && content.kind !== 'json' ||
        content.byteLength === 0
    ) {
        return artifact;
    }
    return {
        ...artifact,
        payload: { ...artifact.payload, content: { kind: 'omitted', limit: 0, reason: 'storage-limit' } }
    };
}

function omitOptionalPayload(artifact: RunArtifact): RunArtifact {
    if (isCapturedOutput(artifact)) {
        return omitCapturedOutput(artifact);
    }
    return isRuntimeAttachment(artifact) ? omitInlineAttachment(artifact) : artifact;
}

export function omitOptionalRunEvidence(result: RunResult): RunResult {
    const artifacts = result.artifacts.map(omitOptionalPayload);
    const omitted = artifacts.some(function payloadChanged(artifact, index) {
        return artifact !== result.artifacts[index];
    });
    return omitted ? { ...result, artifacts } : result;
}
