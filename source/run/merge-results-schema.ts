import { z } from 'zod/v4';
import {
    hasValidOutcomeSources,
    outcomeSourcesSchema,
    runOriginSchema,
    supportedRunRecordVersionSchema
} from '../run-record-header.ts';
import { workIdSchema, runtimeIdSchema } from '../test-backbone/identity-schema.ts';
import { loaderSchema } from '../config/schema.ts';
import { decodeRecordEvidence } from './record-evidence-wire.ts';
import { recordedRunResultSchema } from './recorded-run-result-schema.ts';
import { failureFollowUpSchema } from './failure-follow-up-schema.ts';
import { validateImplementationRecord } from './run-record-format.ts';
import { runSelectionSchema } from './run-selection-schema.ts';
import { mergeFactsSchema, recordedEnvironmentSchema } from './merge-facts-schema.ts';

const adaptersSchema = z.array(z.object({ name: z.string(), version: z.string() }));
const runtimeSchema = z
    .object({
        id: runtimeIdSchema,
        adapters: adaptersSchema,
        machineClass: z.string().nullable(),
        nodeVersion: z.string().nullable(),
        os: z.string().nullable()
    });
const versionsSchema = z.object({
    engine: z.string().nullable(),
    node: z.string(),
    packages: z.record(z.string(), z.string())
});
const mergeRecordData = z.object({
    version: supportedRunRecordVersionSchema,
    kind: z.literal('single'),
    origin: runOriginSchema.nullable().default(null),
    origins: z.array(runOriginSchema).default([]),
    detail: z.literal('detailed'),
    status: z.literal('completed'),
    id: z.string().min(1),
    facts: mergeFactsSchema,
    identities: z.array(workIdSchema),
    runtime: runtimeSchema
        .nullable(),
    versions: versionsSchema,
    failureFollowUp: failureFollowUpSchema,
    result: recordedRunResultSchema
});
export const mergeRecordSchema = z.unknown().superRefine(validateImplementationRecord).pipe(
    z.preprocess(decodeRecordEvidence, mergeRecordData)
);
export type MergeRecord = Readonly<z.output<typeof mergeRecordSchema>>;

const artifactSourcesSchema = z.array(z.object({
    projectRoot: z.string(),
    count: z.number().int().nonnegative()
}));

const lineageSchema = z
    .tuple([ z.object({ id: z.string().min(1), path: z.string() }) ]);
const lineage2Schema = z.object({ id: z.string().min(1), path: z.string() });
const mergedRecordData = mergeRecordData.omit({ status: true, runtime: true, versions: true, origin: true }).extend({
    version: supportedRunRecordVersionSchema,
    kind: z.literal('merged'),
    outcomeSources: outcomeSourcesSchema,
    artifactSources: artifactSourcesSchema.optional(),
    status: z.enum([ 'started', 'completed', 'interrupted' ]),
    startedAt: z.iso.datetime({ offset: true }),
    lineage: lineageSchema
        .rest(lineage2Schema),
    runtime: z.tuple([ mergeRecordData.shape.runtime ]).rest(mergeRecordData.shape.runtime),
    versions: mergeRecordData.shape.versions.omit({ node: true })
});

export const mergedRecordSchema = z.unknown().superRefine(validateImplementationRecord).pipe(
    z.preprocess(decodeRecordEvidence, mergedRecordData.refine(hasValidOutcomeSources))
);

const requestSchema = z
    .object({
        profile: z.string(),
        selection: runSelectionSchema.nullable().default(null),
        shard: z.object({ index: z.number(), total: z.number() }).nullable().default(null)
    });
const inspectedSingleRecord = mergeRecordData
    .extend({
        runtime: mergeRecordData.shape.runtime.default(null),
        versions: mergeRecordData.shape.versions.nullable().default(null),
        loader: loaderSchema.nullable().default(null),
        environment: recordedEnvironmentSchema.nullable().default(null),
        seed: z.string().regex(/^\d+$/u).nullable().default(null),
        request: requestSchema
            .nullable()
            .default(null),
        startedAt: z.iso.datetime({ offset: true }),
        status: z.enum([ 'started', 'completed', 'interrupted' ]),
        facts: mergeFactsSchema.nullable(),
        result: recordedRunResultSchema.nullable()
    })
    .refine(function hasRequiredResult(record) {
        return record.status !== 'completed' || record.result !== null;
    });

const inspectedMergedRecord = mergedRecordData
    .extend({
        artifactSources: artifactSourcesSchema.nullable().default(null)
    })
    .refine(hasValidOutcomeSources)
    .refine(function matchesArtifactSources(record) {
        const { artifactSources, lineage, result } = record;
        if (artifactSources === null) {
            return true;
        }
        const count = artifactSources.reduce(function countArtifacts(total, source) {
            return total + source.count;
        }, 0);
        return artifactSources.length === lineage.length && count === result.artifacts.length;
    });

export const detailedInspectionRecordSchema = z.unknown().superRefine(validateImplementationRecord).pipe(
    z.preprocess(decodeRecordEvidence, z.union([ inspectedSingleRecord, inspectedMergedRecord ]))
);

export const inspectionRecordHeader = z.object({
    version: z.number().int(),
    detail: z.enum([ 'compact', 'detailed' ]).default('detailed'),
    detailAvailability: z.enum([ 'not-recorded', 'pruned', 'unavailable' ]).default('unavailable')
});

export type DetailedInspectionRecord = Readonly<z.output<typeof detailedInspectionRecordSchema>>;
