import { AsyncLocalStorage } from 'node:async_hooks';
import type {
    AttachmentProducer,
    AttachmentLimits,
    FailureArtifactCondition,
    RuntimeAttachments
} from '../engine/runtime-attachment.ts';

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

type AttachmentContextStorage = Readonly<AsyncLocalStorage<AttachmentContext | null>>;
const attachmentContextKey = Symbol.for('@overkill-dev/runtime-attachment-context/v1');

function isAttachmentContextStorage(value: unknown): value is AttachmentContextStorage {
    return value instanceof AsyncLocalStorage;
}
function sharedAttachmentContext(): AttachmentContextStorage {
    const existing: unknown = Reflect.get(globalThis, attachmentContextKey);
    if (isAttachmentContextStorage(existing)) {
        return existing;
    }
    const created = new AsyncLocalStorage<AttachmentContext | null>();
    Object.defineProperty(globalThis, attachmentContextKey, { value: created });
    return created;
}
const attachmentContext = sharedAttachmentContext();

async function rejectUnmanagedAttachment(): Promise<never> {
    throw new TypeError('Runtime attachments require runner-managed integration execution.');
}

function unavailableAttachments(): RuntimeAttachments {
    const unavailable = rejectUnmanagedAttachment;

    return Object.freeze({ open: unavailable, json: unavailable, file: unavailable });
}

export function attachmentsForProducer(producer: AttachmentProducer): RuntimeAttachments {
    return attachmentContext.getStore()?.forProducer(producer) ?? unavailableAttachments();
}

export function resourceAttachments(name: string): RuntimeAttachments {
    return attachmentsForProducer({ kind: 'resource', name });
}

export async function runWithAttachmentContext<Value>(
    context: AttachmentContext | null,
    run: () => Promise<Value>
): Promise<Value> {
    return await attachmentContext.run(context, run);
}

export function preparedResourceAttachments(
    name: string,
    condition: FailureArtifactCondition,
    source: 'boundary-captured' | 'instrumented' | 'native',
    subtype: 'attachment' | 'witness'
): RuntimeAttachments | null {
    return attachmentContext.getStore()?.prepareForProducer({ kind: 'resource', name }, condition, source, subtype) ??
        null;
}

export function currentAttachmentLimits(): AttachmentLimits | null {
    return attachmentContext.getStore()?.limits ?? null;
}

export function currentAttachmentContext(): AttachmentContext | null {
    return attachmentContext.getStore() ?? null;
}
