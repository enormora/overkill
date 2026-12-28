import { z } from 'zod/v4';
import type { RunArtifact } from '../engine/run-result.ts';
import { attemptIdSchema, workIdSchema } from '../test-backbone/identity-schema.ts';
import { testOutcomeSchema } from '../engine/assertion-result-schema.ts';
import { adapterArtifactSchema, artifactIdentityFields, runArtifactIdSchema } from '../engine/artifact-schema.ts';
import { testDebugPayloadSchema } from '../test-backbone/test-debug.ts';
import { boundaryFailureArtifactSchema } from './boundary-failure-artifact-schema.ts';
import { propertyEvidenceSchema } from './property-evidence-schema.ts';
import { runtimeAttachmentArtifactSchema } from './attachment-wire-schema.ts';
import { benchmarkResultSchema } from './benchmark-result-schema.ts';

const id2VariantSchema = z.object({
    subtype: z.literal('debug'),
    attempt: attemptIdSchema,
    scope: z.object({ kind: z.literal('case') })
});
const id2Schema = runArtifactIdSchema.and(id2VariantSchema);
export const debugArtifactSchema = z.strictObject({
    id: id2Schema,
    source: z.enum([ 'native', 'boundary-captured' ]),
    payload: testDebugPayloadSchema
});

export const verdictSchema = z.enum([
    'pass',
    'fail',
    'skip',
    'inconclusive',
    'crashed',
    'process-exhausted',
    'runtime-policy'
]);
export const testAttemptSchema = z.strictObject({
    property: propertyEvidenceSchema.nullable().default(null),
    benchmark: benchmarkResultSchema.nullable().default(null),
    attempt: attemptIdSchema,
    durationMicroseconds: z.number(),
    outcome: testOutcomeSchema.nullable(),
    verdict: verdictSchema
});
const coverageMetricSchema = z.strictObject({ covered: z.number(), total: z.number() });
const hedgeEvidenceSchema = z.strictObject({
    attachments: z.array(runtimeAttachmentArtifactSchema),
    attempts: z.tuple([ testAttemptSchema ]).rest(testAttemptSchema),
    outcome: testOutcomeSchema.nullable(),
    verdict: verdictSchema
});
const id3Schema = runArtifactIdSchema.and(z.object({ subtype: z.literal('log-capture') }));
const runArtifactVariantSchema = z.strictObject({
    id: id3Schema,
    payload: z.strictObject({
        byteLength: z.number(),
        capturedAtMicroseconds: z.number(),
        kind: z.literal('captured-output'),
        omission: z.literal('storage-limit').exactOptional(),
        capture: z.literal('automatic').default('automatic'),
        completeness: z.literal('best-effort').default('best-effort'),
        stream: z.enum([ 'stderr', 'stdout' ]),
        text: z.string(),
        truncated: z.boolean()
    }),
    source: z.enum([ 'boundary-captured', 'native' ])
});
const idSchema = z.strictObject({
    ...artifactIdentityFields,
    subtype: z.literal('coverage'),
    attempt: z.null(),
    scope: z.strictObject({ kind: z.literal('run') })
});
const reportsSchema = z.array(
    z.strictObject({ format: z.enum([ 'html', 'json', 'lcov', 'text', 'v8' ]), path: z.string() })
);
const coveragePayloadSchema = z.strictObject({
    completeness: z.literal('complete'),
    directory: z.string(),
    kind: z.literal('coverage'),
    rawDataDirectory: z.string(),
    reports: reportsSchema,
    summary: z.strictObject({
        branches: coverageMetricSchema,
        functions: coverageMetricSchema,
        lines: coverageMetricSchema
    })
});
const runArtifactVariant2Schema = z.strictObject({
    id: idSchema,
    payload: coveragePayloadSchema,
    source: z.literal('v8-native')
});
const id4Schema = runArtifactIdSchema.and(z.object({ subtype: z.literal('hedged-conflict') }));
const runArtifactVariant3Schema = z.strictObject({
    id: id4Schema,
    payload: z.strictObject({
        authoritative: hedgeEvidenceSchema,
        conflicting: hedgeEvidenceSchema,
        kind: z.literal('hedged-conflict'),
        work: workIdSchema
    }),
    source: z.literal('native')
});
export const runArtifactSchema: z.ZodType<RunArtifact> = z.union([
    debugArtifactSchema,
    boundaryFailureArtifactSchema,
    adapterArtifactSchema,
    runtimeAttachmentArtifactSchema,
    runArtifactVariantSchema,
    runArtifactVariant2Schema,
    runArtifactVariant3Schema
]);

export function parseRunArtifacts(value: unknown): readonly RunArtifact[] {
    return z.array(runArtifactSchema).parse(value);
}
