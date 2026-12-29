import { z } from 'zod/v4';
import {
    familyVariantSchema,
    workIdSchema,
    runtimeIdSchema,
    workloadIdSchema,
    attemptIdSchema
} from '../test-backbone/identity-schema.ts';
import { resourceCheckEndpointSchema } from './resource-check-channel.ts';
import { workloadInputsSchema } from './collected-run-plan-schema.ts';
import type { WorkerPoolTaskWithoutPort } from './worker-pool-host-protocol.ts';
import { executionCommandFields } from './run-command-schema.ts';
import { hostProcessSchema } from './run-execution-descriptors-schema.ts';
import { attachmentEndpointSchema } from './attachment-wire-schema.ts';

const workUnitSchema = z.strictObject({
    familyVariant: familyVariantSchema.default(null),
    key: z.string(),
    mode: z.enum([ 'case', 'file', 'group' ]),
    runtimes: z.array(runtimeIdSchema),
    workload: workloadIdSchema.nullable()
});
const traceUnitSchema = z.union([ workUnitSchema, z.strictObject({ child: z.string(), parent: workUnitSchema }) ]);
const assignedUnitSchema = z.strictObject({
    attempt: z.templateLiteral([ 'attempt-', z.number() ]),
    traceUnit: traceUnitSchema,
    work: z.array(workIdSchema)
});
const commandSchema = z.strictObject({
    ...executionCommandFields,
    capture: z.enum([ 'buffered', 'live' ]),
    attachmentEndpoint: attachmentEndpointSchema.nullable(),
    hostProcess: hostProcessSchema,
    workerLifecycle: z.enum([ 'fresh-worker-per-unit', 'reuse' ])
});
const lifecycleFields = {
    lane: z.string(),
    lifecycle: z.strictObject({ token: z.string(), endpoint: resourceCheckEndpointSchema.nullable().default(null) })
};
const boundaryUsesSchema = z.array(z.strictObject({ boundaryKey: z.string(), count: z.number() }));
const resourcesSchema = z.array(z.strictObject({ boundaryKey: z.string(), payload: z.json() }));
const projectedResourcesSchema = z.strictObject({
    resources: resourcesSchema
});
const runSchema = z.strictObject({
    kind: z.literal('run'),
    ...lifecycleFields,
    assignedUnits: z.array(assignedUnitSchema),
    assignedWork: z.array(workIdSchema),
    workloadInputs: workloadInputsSchema.default([]),
    boundaryUseCounts: boundaryUsesSchema,
    command: commandSchema,
    projectedResources: projectedResourcesSchema,
    runWork: z.array(workIdSchema).nullable(),
    startedAtMilliseconds: z.number()
});
const acquireRunResourcesSchema = z.strictObject({
    kind: z.literal('acquire-run-resources'),
    ...lifecycleFields,
    assignedWork: z.array(workIdSchema),
    workloadInputs: workloadInputsSchema.default([]),
    boundaryKeys: z.array(z.string()),
    boundaryUseCounts: boundaryUsesSchema,
    command: commandSchema
});
const completeResourceOwnerWorkSchema = z.strictObject({
    kind: z.literal('complete-resource-owner-work'),
    ...lifecycleFields,
    boundaryKeys: z.array(z.string())
});
export const workerPoolTaskSchema: z.ZodType<WorkerPoolTaskWithoutPort> = z.discriminatedUnion('kind', [
    z.strictObject({
        kind: z.literal('prepare-resource-artifacts'),
        ...lifecycleFields,
        work: workIdSchema,
        attempt: attemptIdSchema,
        attachmentEndpoint: attachmentEndpointSchema.nullable()
    }),
    z.strictObject({ kind: z.literal('collect'), command: commandSchema }),
    runSchema,
    acquireRunResourcesSchema,
    completeResourceOwnerWorkSchema,
    z.strictObject({ kind: z.enum([ 'dispose-run-resources', 'dispose-lane-lifecycle' ]), ...lifecycleFields })
]);
