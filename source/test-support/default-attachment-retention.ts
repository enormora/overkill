import { defaultAttachmentLimits, type AttachmentLimits } from '../test-backbone/runtime-attachment.ts';
import { createRunEvidenceMemory, type RunEvidenceMemory } from '../run/run-evidence-memory.ts';

const attachmentMemoryBytes = 268_435_456;

type AttachmentRetentionDefaults = {
    readonly limits: AttachmentLimits;
    readonly memory: RunEvidenceMemory;
};

export function defaultAttachmentRetention(): AttachmentRetentionDefaults {
    return { limits: defaultAttachmentLimits, memory: createRunEvidenceMemory(attachmentMemoryBytes) };
}
