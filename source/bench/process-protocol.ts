import { AsyncLocalStorage } from 'node:async_hooks';
import { z } from 'zod/v4';
import type { ReadonlyDeep } from 'type-fest';
import type { ProcessCommand } from './process-command.ts';
import type { ProcessInstrumentation } from './process-measurement.ts';
import { measuredProcessSchema, processObservationSchema } from './process-observation.ts';

export const processExecutionSchema = z.discriminatedUnion('status', [
    z.strictObject({
        status: z.literal('measured'),
        result: measuredProcessSchema,
        cleanupFailure: z.string().nullable()
    }),
    z.strictObject({
        status: z.literal('failed'),
        message: z.string(),
        output: processObservationSchema.shape.output,
        cleanupFailure: z.string().nullable()
    })
]);
export type ProcessExecution = ReadonlyDeep<z.infer<typeof processExecutionSchema>>;
export type ChildProfileRequest = { readonly kind: 'cpu' | 'heap'; readonly location: string; };
export type ProcessHelperRequest =
    { readonly kind: 'cancel'; } |
    { readonly kind: 'close'; } |
    {
        readonly kind: 'run';
        readonly timeline: boolean;
        readonly profiling?: ChildProfileRequest;
        readonly id: number;
        readonly request: ProcessCommand;
        readonly instrumentation: ProcessInstrumentation;
        readonly maximumBytes: number;
    };
export const processHelperReplySchema = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('ready'), version: z.literal(1) }),
    z.strictObject({
        kind: z.literal('checkpoint'),
        id: z.number().int().nonnegative(),
        name: z.string(),
        startMicroseconds: z.number().nonnegative(),
        durationMicroseconds: z.number().nonnegative(),
        outcome: z.enum([ 'complete', 'failed' ])
    }),
    z.strictObject({
        kind: z.literal('started'),
        id: z.number().int().nonnegative(),
        pid: z.number().int().positive()
    }),
    z.strictObject({
        kind: z.literal('complete'),
        id: z.number().int().nonnegative(),
        execution: processExecutionSchema
    })
]);
export type ProcessHelperReply = ReadonlyDeep<z.infer<typeof processHelperReplySchema>>;

export const childProfileContext = new AsyncLocalStorage<ChildProfileRequest>();
