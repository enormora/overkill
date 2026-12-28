import { ambientValue } from '../platform/platform.ts';
import type {
    AttachmentProducer,
    AttachmentLimits,
    FailureArtifactCondition,
    RuntimeAttachments
} from '../test-backbone/runtime-attachment.ts';

export type AttachmentContext = {
    readonly limits: AttachmentLimits;
    readonly prepareForProducer: (
        producer: AttachmentProducer,
        condition: FailureArtifactCondition,
        source: 'boundary-captured' | 'instrumented' | 'native',
        subtype: 'attachment' | 'witness'
    ) => RuntimeAttachments;
    readonly forProducer: (producer: AttachmentProducer) => RuntimeAttachments;
};

const attachmentContext = ambientValue<AttachmentContext | null>(
    Symbol.for('@overkill-dev/runtime-attachment-context/v1'),
    'attempt'
);

async function rejectUnmanagedAttachment(): Promise<never> {
    throw new TypeError('Runtime attachments require runner-managed integration execution.');
}

function unavailableAttachments(): RuntimeAttachments {
    const unavailable = rejectUnmanagedAttachment;

    return Object.freeze({ open: unavailable, json: unavailable, file: unavailable });
}

export function attachmentsForProducer(producer: AttachmentProducer): RuntimeAttachments {
    return attachmentContext.read()?.forProducer(producer) ?? unavailableAttachments();
}

export function resourceAttachments(name: string): RuntimeAttachments {
    return attachmentsForProducer({ kind: 'resource', name });
}

export async function runWithAttachmentContext<Value>(
    context: AttachmentContext | null,
    run: () => Promise<Value>
): Promise<Value> {
    return await attachmentContext.runWith(context, run);
}

export function preparedResourceAttachments(
    name: string,
    condition: FailureArtifactCondition,
    source: 'boundary-captured' | 'instrumented' | 'native',
    subtype: 'attachment' | 'witness'
): RuntimeAttachments | null {
    return attachmentContext.read()?.prepareForProducer({ kind: 'resource', name }, condition, source, subtype) ??
        null;
}

export function currentAttachmentLimits(): AttachmentLimits | null {
    return attachmentContext.read()?.limits ?? null;
}

export function currentAttachmentContext(): AttachmentContext | null {
    return attachmentContext.read() ?? null;
}
