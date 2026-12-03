import { z } from 'zod/v4';

const target = z.strictObject({
    kind: z.enum([ 'worker', 'supervised-process', 'node-child' ]),
    pid: z.number().int().positive(),
    threadId: z.number().int().nonnegative(),
    nodeVersion: z.string()
});
const window = z.strictObject({
    elapsedMilliseconds: z.number().nonnegative(),
    limitMilliseconds: z.number().positive()
});
export const benchmarkProfileOutcomeSchema = z.discriminatedUnion('status', [
    z.strictObject({ status: z.literal('unavailable'), reason: z.string() }),
    z.strictObject({ status: z.literal('captured'), target, window, path: z.string() }),
    z.strictObject({ status: z.literal('incomplete'), target, window, path: z.string().nullable(), reason: z.string() })
]);
