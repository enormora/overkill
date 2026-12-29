import { z } from 'zod/v4';
import { implementationCatalogSchema } from '../implementation-catalog.ts';
import { caseIdSchema, workIdSchema } from '../test-backbone/identity-schema.ts';
import { propertyWitnessSchema } from '../test-backbone/witness-file.ts';
import { parseChildProcessMessage } from './child-process-protocol.ts';
import type {
    SupervisedChildCommand,
    SupervisedAssignmentCommand,
    SupervisedParentMessage
} from './supervised-protocol.ts';
import { supervisedCommandFields } from './run-command-schema.ts';
import {
    assignedPropertyPoliciesSchema,
    workloadInputsSchema
} from './collected-run-plan-schema.ts';
import { attachmentEndpointSchema } from './attachment-wire-schema.ts';

const corpusDiagnosticSchema = z.strictObject({ path: z.string(), reason: z.string() });
const propertyCorpusEntriesSchema = z.strictObject({
    checkedIn: z.array(propertyWitnessSchema),
    localCache: z.array(propertyWitnessSchema),
    diagnostics: z.array(corpusDiagnosticSchema)
});
const propertyCorpusSnapshotSchema = z
    .union([
        propertyCorpusEntriesSchema.extend({ replay: propertyWitnessSchema }),
        propertyCorpusEntriesSchema
    ])
    .default({ checkedIn: [], localCache: [], diagnostics: [] });

const witnessReplayCommandSchema = z.strictObject({
    ...supervisedCommandFields,
    kind: z.literal('run'),
    propertyReplay: propertyWitnessSchema
});

const commandSchema: z.ZodType<SupervisedChildCommand> = z.union([
    witnessReplayCommandSchema,
    z.strictObject({ ...supervisedCommandFields, kind: z.literal('collect') }),
    z.strictObject({ ...supervisedCommandFields, kind: z.literal('run') })
]);
const assignmentSchema: z.ZodType<SupervisedAssignmentCommand> = z.union([
    z.strictObject({
        kind: z.literal('assign'),
        implementations: implementationCatalogSchema.nullable().default(null),
        corpus: propertyCorpusSnapshotSchema,
        assignedWork: z.array(workIdSchema),
        analysisCollection: z.json().optional(),
        propertyPolicies: assignedPropertyPoliciesSchema.default([]),
        workloadInputs: workloadInputsSchema.default([]),
        attachmentEndpoint: attachmentEndpointSchema.nullable()
    }),
    z.strictObject({
        kind: z.literal('assign'),
        implementations: implementationCatalogSchema.nullable().default(null),
        assignedCases: z.array(caseIdSchema),
        attachmentEndpoint: attachmentEndpointSchema.nullable()
    })
]);
export const supervisedCancellationSchema = z.strictObject({ kind: z.literal('cancel') });

export const ordinarySupervisedParentMessageSchema: z.ZodType<SupervisedParentMessage> = z.union([
    commandSchema,
    assignmentSchema,
    z.strictObject({ kind: z.literal('select-analysis'), workIds: z.array(workIdSchema).min(1) })
]);

const frozenCommandKinds = new Set([ 'collect-frozen', 'run-frozen', 'run-session' ]);

export async function parseSupervisedParentMessage(message: unknown): Promise<SupervisedParentMessage> {
    const kind: unknown = typeof message === 'object' && message !== null ? Reflect.get(message, 'kind') : null;
    if (typeof kind === 'string' && frozenCommandKinds.has(kind)) {
        const { frozenSupervisedCommandSchema, sessionSupervisedCommandSchema } = await import(
            './frozen-supervised-command-schema.ts'
        );
        return parseChildProcessMessage<SupervisedChildCommand>(
            message,
            kind === 'run-session' ? sessionSupervisedCommandSchema : frozenSupervisedCommandSchema
        );
    }
    return parseChildProcessMessage(message, ordinarySupervisedParentMessageSchema);
}
