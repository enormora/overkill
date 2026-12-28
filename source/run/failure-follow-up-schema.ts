import { z } from 'zod/v4';
import { runArtifactIdSchema } from '../engine/artifact-schema.ts';
import { attemptIdSchema, workIdSchema } from '../test-backbone/identity-schema.ts';
import type { FailureFollowUp } from '../engine/run-result.ts';
import { recordedDiagnosticVolumeSchema } from './recorded-evidence-schema.ts';

const operand = z.string().min(1).regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u);
const command = {
    cwd: operand,
    configPath: operand,
    diagnosticVolume: recordedDiagnosticVolumeSchema,
    profile: operand
};
const rerun = z.object({
    ...command,
    kind: z.literal('rerun'),
    command: z.enum([ 'run', 'bench' ]),
    file: operand,
    filter: operand,
    runtimes: z.array(operand),
    seed: z.string().regex(/^\d+$/u)
});

const actionSchema = z.discriminatedUnion('kind', [
    rerun,
    z.object({
        ...command,
        kind: z.literal('replay-witness'),
        artifact: runArtifactIdSchema,
        path: operand,
        fallback: rerun.nullable()
    }),
    z.object({
        kind: z.literal('unavailable'),
        reason: z.enum([ 'missing-context', 'unsupported-execution', 'broader-selection' ]),
        scope: z.string().nullable()
    })
]);
const entry = z.object({
    workId: workIdSchema,
    attempt: attemptIdSchema,
    action: actionSchema
});

export const failureFollowUpSchema: z.ZodType<readonly FailureFollowUp[]> = z.array(entry).default([]);
