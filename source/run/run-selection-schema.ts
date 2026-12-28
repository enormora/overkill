import { z } from 'zod/v4';
import { caseIdSchema, familyVariantSchema, workIdSchema } from '../test-backbone/identity-schema.ts';
import type { RunFilter, RunSelection } from './run-request-types.ts';
import { invalidRunSelectionMessage } from './run-selection-filters.ts';

const field = z.enum([ 'file', 'owner', 'params', 'suite', 'tag', 'title', 'workload' ]);

const filterSchema: z.ZodType<RunFilter> = z.lazy(function recursiveFilter() {
    const filters = z.tuple([ filterSchema ]).rest(filterSchema);
    return z.discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('all'), filters }),
        z.strictObject({ kind: z.literal('any'), filters }),
        z.strictObject({ kind: z.literal('not'), filter: filterSchema }),
        z.strictObject({ kind: z.literal('case-id'), id: caseIdSchema }),
        z.strictObject({ kind: z.literal('work-id'), id: workIdSchema }),
        z.strictObject({ kind: z.literal('family-variant'), variant: familyVariantSchema }),
        z.strictObject({ kind: z.literal('contains'), field, value: z.string() }),
        z.strictObject({ kind: z.literal('equals'), field, value: z.string() }),
        z.strictObject({ kind: z.literal('glob'), field, pattern: z.string() }),
        z.strictObject({ kind: z.literal('runtime'), runtime: z.string() }),
        z.strictObject({ kind: z.literal('runtime-variant'), runtime: z.string(), variantId: z.string() }),
        z.strictObject({
            kind: z.literal('runtime-dimension'),
            runtime: z.string(),
            dimension: z.string(),
            value: z.string()
        }),
        z.strictObject({
            kind: z.literal('runtime-scenario'),
            runtime: z.string(),
            scenario: z.string(),
            value: z.string()
        })
    ]);
});

export const runSelectionSchema: z.ZodType<RunSelection> = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('all') }),
    z.strictObject({ kind: z.literal('none') }),
    z.strictObject({ kind: z.literal('filter'), filter: filterSchema })
]);

export function parseRunSelection(value: unknown): RunSelection {
    const message = invalidRunSelectionMessage(value);
    if (message !== null) {
        throw new TypeError(message);
    }
    return runSelectionSchema.parse(value);
}
