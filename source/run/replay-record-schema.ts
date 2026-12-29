import { z } from 'zod/v4';
import { runOriginSchema, supportedRunRecordVersionSchema } from '../run-record-header.ts';
import { resourceCheckSnapshotSchema } from '../engine/assertion-result-schema.ts';
import { witnessFileSchema } from '../test-backbone/witness-file.ts';
import { workIdSchema } from '../test-backbone/identity-schema.ts';
import { replayTraceSchema } from './replay-trace-schema.ts';
import { collectedRunPlanSchema } from './collected-run-plan-schema.ts';
import { frozenMicrotestPolicySchema } from './frozen-run-policy-schema.ts';
import { replayPlanningSchema } from './replay-planning-schema.ts';
import { validateImplementationRecord } from './run-record-format.ts';

const replayRequestSchema = frozenMicrotestPolicySchema.shape.request.extend({
    capture: z.enum([ 'buffered', 'live' ]),
    baselineUpdateMode: z.enum([ 'apply', 'bootstrap', 'diff', 'none', 'update' ]),
    seed: z.strictObject({ value: z.string().regex(/^\d+$/u) }),
    workers: z.number().int().positive().nullable()
});
const resultSchema = z
    .object({
        resourceChecks: z.array(resourceCheckSnapshotSchema).default([]),
        planStatus: z.enum([ 'planned', 'empty-selection', 'empty-shard' ]),
        perTest: z.array(z.object({ workId: workIdSchema }))
    });
const versionsSchema = z.object({
    node: z.string(),
    engine: z.string().nullable().default(null),
    packages: z.record(z.string(), z.string())
});
const replayRecordData = z
    .object({
        version: supportedRunRecordVersionSchema,
        kind: z.literal('single'),
        origin: runOriginSchema.nullable().default(null),
        collectionDirectory: z.string().nullable().default(null),
        environment: z.object({ projectRoot: z.string() }).nullable().default(null),
        detail: z.literal('detailed'),
        id: z.string().min(1),
        seed: z.string().regex(/^\d+$/u),
        request: replayRequestSchema,
        loader: frozenMicrotestPolicySchema.shape.loader,
        engine: frozenMicrotestPolicySchema.shape.engine,
        status: z.enum([ 'started', 'completed', 'interrupted' ]),
        replayPlan: collectedRunPlanSchema,
        replayProfile: z.unknown(),
        replayWitness: witnessFileSchema.nullable().default(null),
        identities: z.array(workIdSchema),
        facts: replayPlanningSchema,
        placementTrace: replayTraceSchema.nullable(),
        result: resultSchema
            .nullable(),
        versions: versionsSchema
    })
    .refine(function familyRecord(record) {
        return record.facts.family !== null;
    })
    .refine(function completedResult(record) {
        return record.status !== 'completed' || record.result !== null;
    })
    .transform(function retainHistoricalRoot({ environment, ...record }) {
        return { ...record, historicalProjectRoot: environment?.projectRoot ?? null };
    });

export const replayRecordSchema = z
    .unknown()
    .superRefine(validateImplementationRecord)
    .pipe(replayRecordData);
