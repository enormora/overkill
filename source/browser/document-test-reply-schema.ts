import { z } from 'zod/v4';
import { testOutcomeSchema } from '../engine/assertion-result-schema.ts';
import { runnerErrorSchema } from '../engine/runner-error-schema.ts';
import type { DocumentTestReply } from '../in-page/document-test-reply.ts';
import { attemptIdSchema, workIdSchema } from '../test-backbone/identity-schema.ts';

const runnerErrors = z.array(runnerErrorSchema);
const completedSchema = z.strictObject({ kind: z.literal('completed'), outcome: testOutcomeSchema, runnerErrors });
const crashedSchema = z.strictObject({ kind: z.literal('crashed'), runnerErrors });

export const documentTestReplySchema: z.ZodType<DocumentTestReply> = z.strictObject({
    attempt: attemptIdSchema,
    result: z.discriminatedUnion('kind', [ completedSchema, crashedSchema ]),
    work: workIdSchema
});
