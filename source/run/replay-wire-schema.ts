import { z } from 'zod/v4';
import { witnessFileSchema } from '../test-backbone/witness-file.ts';
import { collectedRunPlanSchema } from './collected-run-plan-schema.ts';
import type { ReplayWire } from './run-types.ts';

export const replayWireSchema: z.ZodType<ReplayWire> = z.union([
    z.strictObject({
        kind: z.literal('record'),
        plan: collectedRunPlanSchema,
        witness: witnessFileSchema.nullable().default(null)
    }),
    z.strictObject({
        kind: z.literal('witness'),
        witness: witnessFileSchema,
        moduleGraph: z.enum([ 'current', 'fresh' ]).default('fresh')
    })
]);
