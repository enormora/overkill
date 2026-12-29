import { z } from 'zod/v4';
import {
    familyVariantSchema,
    attemptIdSchema,
    caseIdSchema,
    runtimeIdSchema,
    workloadIdSchema
} from '../test-backbone/identity-schema.ts';
import { runArtifactSubtypes } from '../test-backbone/run-artifact-id.ts';

export const artifactIdentityFields = {
    familyVariant: familyVariantSchema.default(null),
    runtimes: z.array(runtimeIdSchema),
    sequence: z.number(),
    workload: workloadIdSchema.nullable()
};
const runArtifactIdVariantSchema = z.strictObject({
    ...artifactIdentityFields,
    subtype: z.enum(runArtifactSubtypes),
    attempt: z.null(),
    scope: z.strictObject({ kind: z.literal('run') })
});
const runArtifactIdVariant2Schema = z.strictObject({
    ...artifactIdentityFields,
    subtype: z.enum(runArtifactSubtypes),
    attempt: attemptIdSchema,
    scope: z.strictObject({
        activeCases: z.array(caseIdSchema),
        case: caseIdSchema,
        confidence: z.enum([ 'active-case', 'concurrent-active' ]),
        kind: z.literal('case')
    })
});
export const runArtifactIdSchema = z.union([
    runArtifactIdVariantSchema,
    runArtifactIdVariant2Schema
]);

const idSchema = runArtifactIdSchema.and(z.object({ subtype: z.literal('adapter') }));
export const adapterArtifactSchema = z.strictObject({
    id: idSchema,
    payload: z.strictObject({ kind: z.literal('adapter'), adapter: z.string(), facts: z.json() }),
    source: z.literal('native')
});
