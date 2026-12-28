import type { ReadonlyDeep } from 'type-fest';
import { z } from 'zod';
import { runOriginSchema } from '../run-record-header.ts';
import { caseIdSchema as caseId } from '../test-backbone/identity-schema.ts';
import { caseHistoryStatusSchema, durationHistoryStateSchema } from './duration-history-storage.ts';

const timestamp = z.iso.datetime({ offset: true });
const count = z.number().int().nonnegative();
const observation = z.strictObject({ runId: z.string(), observedAt: timestamp, status: caseHistoryStatusSchema });
const summary = z.strictObject({
    id: z.string(),
    startedAt: timestamp,
    profile: z.string(),
    testFamily: z.string(),
    status: z.enum([ 'interrupted', 'runner-error', 'failed', 'inconclusive', 'passed' ]),
    durationMicroseconds: z.number().nonnegative().nullable(),
    origins: z.array(runOriginSchema).default([]),
    replayable: z.boolean()
});
const receipt = z.strictObject({
    id: z.string(),
    startedAt: timestamp,
    state: z.enum([ 'provisional', 'completed', 'interrupted' ])
});
const casesSchema = z.array(z.strictObject({
    identity: caseId,
    observations: z.array(observation),
    counters: z.strictObject({ failed: count, inconclusive: count, passed: count, skipped: count })
}));
const projectHistory = z.strictObject({
    updatedAt: timestamp,
    summaries: z.array(summary),
    receipts: z.array(receipt)
});
export const legacyCompactHistorySchema = projectHistory.extend({
    version: z.literal(1),
    durations: durationHistoryStateSchema,
    cases: casesSchema
});
const checkoutHistorySchema = z.strictObject({
    checkout: runOriginSchema.shape.checkout.nullable(),
    durations: durationHistoryStateSchema,
    cases: z.array(casesSchema.element.extend({ lastObservedAt: timestamp }))
});
const checkoutHistoryVersion = 2;
export const compactHistorySchema = projectHistory
    .extend({
        version: z.literal(checkoutHistoryVersion),
        checkouts: z.array(checkoutHistorySchema)
    })
    .refine(function uniqueCheckouts(index) {
        const checkouts = new Set(index.checkouts.map(function (entry) {
            return entry.checkout;
        }));
        return checkouts.size === index.checkouts.length;
    });
export type CheckoutHistory = ReadonlyDeep<z.output<typeof checkoutHistorySchema>>;
export type CompactHistory = ReadonlyDeep<z.output<typeof compactHistorySchema>>;
export type HistoryRunSummary = ReadonlyDeep<z.output<typeof summary>>;

export type LegacyCompactHistory = ReadonlyDeep<z.output<typeof legacyCompactHistorySchema>>;
