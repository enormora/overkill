import { hash } from 'node:crypto';
import { z } from 'zod/v4';
import type { FamilyValue } from '../engine/test-family.ts';

const childProcessMessageKind = 'overkill-child-message';

const envelopeSchema = z.strictObject({
    correlationId: z.string(),
    kind: z.literal(childProcessMessageKind),
    message: z.unknown()
});

export type ChildProcessEnvelope<Message> = {
    readonly correlationId: string;
    readonly kind: typeof childProcessMessageKind;
    readonly message: Message;
};

export function encodedAnalysisCollectionFingerprint(encoded: string): string {
    return hash('sha256', encoded);
}

export function analysisCollectionFingerprint(value: FamilyValue): string {
    return encodedAnalysisCollectionFingerprint(JSON.stringify(value));
}

function isRecord(value: unknown): value is Readonly<Record<PropertyKey, unknown>> {
    return typeof value === 'object' && value !== null;
}

export function childProcessEnvelope<Message>(
    correlationId: string,
    message: Message
): ChildProcessEnvelope<Message> {
    return {
        correlationId,
        kind: childProcessMessageKind,
        message
    };
}

export function readChildProcessEnvelope(
    value: unknown,
    correlationId: string
): ChildProcessEnvelope<unknown> | null {
    if (!isRecord(value) || value.kind !== childProcessMessageKind || value.correlationId !== correlationId) {
        return null;
    }

    const parsed = envelopeSchema.safeParse(value);

    if (!parsed.success) {
        throw new TypeError('Invalid child-process IPC payload.', { cause: parsed.error });
    }

    return parsed.data;
}

export function parseChildProcessMessage<Message>(
    message: unknown,
    schema: Readonly<z.ZodType<Message>>
): Message {
    const payload = schema.safeParse(message);

    if (!payload.success) {
        throw new TypeError('Invalid child-process IPC payload.', { cause: payload.error });
    }

    return payload.data;
}

export function envelopeMessage<Message>(
    value: unknown,
    correlationId: string,
    messageSchema: Readonly<z.ZodType<Message>>
): Message | null {
    const envelope = readChildProcessEnvelope(value, correlationId);
    return envelope === null ? null : parseChildProcessMessage(envelope.message, messageSchema);
}
