import { z } from 'zod/v4';
import { attemptIdSchema, workIdSchema } from '../test-backbone/identity-schema.ts';
import type { DocumentTestRequest } from '../test-backbone/remote-case-body.ts';

const integerPattern = /^-?\d+$/u;
const documentTestRequestSchema = z.strictObject({
    attempt: attemptIdSchema,
    seed: z.string().regex(integerPattern).transform(BigInt),
    work: workIdSchema
});

export function encodeDocumentTestRequest(request: DocumentTestRequest): string {
    const { attempt, seed, work } = request;
    return JSON.stringify({ attempt, seed: String(seed), work });
}

export function decodeDocumentTestRequest(message: string): DocumentTestRequest {
    return documentTestRequestSchema.parse(JSON.parse(message));
}
