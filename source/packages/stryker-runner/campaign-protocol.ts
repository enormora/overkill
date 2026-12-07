import { z } from 'zod/v4';
import type { JsonValue } from 'type-fest';
import { InvocationDeadlineExceededError, isInvocationCancellation } from '../../invocation-budget.ts';
import { restoreRunExecutionFailure, runExecutionFailure } from '../../run/execution-failure.ts';
import { parseFrozenMicrotestPolicy } from '../../run/frozen-run-policy.ts';
import { parseRunResult } from '../../run/run-result-schema.ts';
import { parseRunExecutionFailure } from '../../run/execution-failure-schema.ts';
import { parseRunArtifacts } from '../../run/run-artifact-schema.ts';
import { campaignBaselineSchema } from './mutation-catalog.ts';
import { mutationSandboxSchema } from './mutation-sandbox.ts';

export const campaignProtocolVersion = 2;

const jsonSchema: z.ZodType<JsonValue> = z.json();

export const campaignEndpointSchema = z.strictObject({ port: z.number().int().positive(), token: z.uuid() }).readonly();
export type CampaignEndpoint = z.output<typeof campaignEndpointSchema>;
const requestSchema = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('register'), root: z.string().min(1) }),
    z.strictObject({ kind: z.literal('resolve-policy'), sandbox: mutationSandboxSchema, settings: z.unknown() }),
    z.strictObject({ kind: z.literal('publish'), baseline: campaignBaselineSchema }),
    z.strictObject({ kind: z.literal('fetch') }),
    z.strictObject({
        kind: z.literal('invoke'),
        data: jsonSchema
    }),
    z.strictObject({ kind: z.literal('release') })
]);
export const campaignRequestSchema = z.strictObject({
    kind: z.literal('request'),
    version: z.literal(campaignProtocolVersion),
    token: z.uuid(),
    id: z.number().int().nonnegative(),
    timeoutMilliseconds: z.number().nullable(),
    request: requestSchema
});
export const campaignFrameSchema = z.union([
    campaignRequestSchema,
    z.strictObject({
        kind: z.literal('cancel'),
        version: z.literal(campaignProtocolVersion),
        token: z.uuid(),
        cancel: z.number().int().nonnegative(),
        reason: z.enum([ 'deadline', 'cancelled' ])
    })
]);
export type CampaignRequest = Readonly<z.input<typeof campaignRequestSchema>['request']>;
const responseSchema = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('accepted') }),
    z.strictObject({ kind: z.literal('registered'), campaign: z.uuid() }),
    z.strictObject({ kind: z.literal('policy'), policy: z.unknown().transform(parseFrozenMicrotestPolicy) }),
    z.strictObject({ kind: z.literal('baseline'), baseline: campaignBaselineSchema.nullable() }),
    z.strictObject({ kind: z.literal('error'), message: z.string() }),
    z.strictObject({
        kind: z.literal('result'),
        result: z.unknown().transform(parseRunResult),
        data: jsonSchema,
        deadlineExceeded: z.boolean()
    }),
    z.strictObject({
        kind: z.literal('failure'),
        failure: z.unknown().transform(parseRunExecutionFailure),
        artifacts: z.unknown().transform(parseRunArtifacts),
        data: jsonSchema
    }),
    z.strictObject({
        kind: z.literal('timeout'),
        artifacts: z.unknown().transform(parseRunArtifacts),
        data: jsonSchema
    })
]);
export const campaignResponseSchema = z.strictObject({
    version: z.literal(campaignProtocolVersion),
    id: z.number().int().nonnegative(),
    response: responseSchema
});
export type CampaignResponse = Readonly<z.output<typeof campaignResponseSchema>['response']>;

export function failedCampaignPolicy(error: unknown, signal: Readonly<AbortSignal>): CampaignResponse {
    if (signal.reason instanceof InvocationDeadlineExceededError && isInvocationCancellation(error, signal)) {
        return { kind: 'timeout', artifacts: [], data: null };
    }
    return { kind: 'failure', artifacts: [], failure: runExecutionFailure(error), data: null };
}

export function readCampaignPolicy(
    response: CampaignResponse
): Extract<CampaignResponse, { readonly kind: 'policy'; }>['policy'] {
    if (response.kind === 'timeout') {
        throw new InvocationDeadlineExceededError();
    }
    if (response.kind === 'failure') {
        throw restoreRunExecutionFailure(response.failure);
    }
    if (response.kind !== 'policy') {
        throw new Error('Campaign IPC did not return a frozen execution policy.');
    }
    return response.policy;
}
