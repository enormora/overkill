import { z } from 'zod/v4';
import { attemptIdSchema, caseIdSchema, workIdSchema } from '../test-backbone/identity-schema.ts';
import type { RunnerError } from './run-result.ts';

const diagnosticsSchema = z.array(z.strictObject({ label: z.string(), value: z.string() }));
export const runnerErrorSchema: z.ZodType<RunnerError> = z.strictObject({
    attributedToAttempt: attemptIdSchema.nullable(),
    attributedTo: caseIdSchema.nullable(),
    attributedToWork: workIdSchema.nullable().default(null),
    cause: z.unknown(),
    diagnostics: diagnosticsSchema,
    message: z.string(),
    subtype: z.enum([
        'artifact',
        'attribution-drift',
        'coverage',
        'crash',
        'fixture',
        'loader',
        'measurement',
        'merge',
        'permission',
        'reporter',
        'process-exhaustion',
        'runtime-state',
        'witness-replay',
        'runtime-policy',
        'uncaught-exception',
        'unhandled-rejection'
    ])
});
