import { z } from 'zod/v4';
import { runnerErrorSchema } from '../engine/runner-error-schema.ts';
import type { WorkerPoolHostCommand } from './worker-pool-host-protocol.ts';
import { hostProcessSchema } from './run-command-schema.ts';
import { workerPoolTaskSchema } from './worker-pool-task-schema.ts';

export const workerPoolHostCommandSchema: z.ZodType<WorkerPoolHostCommand> = z.discriminatedUnion('kind', [
    z.strictObject({
        kind: z.literal('task-reply'),
        taskId: z.string(),
        reply: z.strictObject({
            kind: z.literal('resource-artifacts-prepared'),
            request: z.string(),
            runnerErrors: z.array(runnerErrorSchema)
        })
    }),
    z.strictObject({ kind: z.literal('abort-task'), taskId: z.string() }),
    z.strictObject({
        kind: z.literal('configure'),
        options: z.strictObject({
            cwd: z.string(),
            hostProcess: hostProcessSchema,
            testFamily: z.string(),
            workerCount: z.number().int().positive(),
            workerLifecycle: z.enum([ 'fresh-worker-per-unit', 'reuse' ])
        })
    }),
    z.strictObject({ kind: z.enum([ 'destroy', 'finish-process-usage-tracking' ]) }),
    z.strictObject({ kind: z.literal('run-task'), task: workerPoolTaskSchema, taskId: z.string() }),
    z.strictObject({ kind: z.literal('start-process-usage-tracking'), samplingIntervalMilliseconds: z.number() })
]);
