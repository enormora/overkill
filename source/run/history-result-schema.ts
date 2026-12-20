import { z } from 'zod';
import { hasAttachmentStorageOmission } from '../engine/runtime-attachment.ts';
import { runtimeAttachmentArtifactSchema } from './attachment-wire-schema.ts';
import { baselineReportSummariesSchema } from './baseline-report-schema.ts';
import { runObservationFields, runOutcomeObservationSchema } from './run-result-schema.ts';

const storedArtifacts = z.array(z.unknown()).default([]);
const omittedCaptureSchema = z.object({
    payload: z.object({ kind: z.literal('captured-output'), omission: z.literal('storage-limit') })
});
export const historyResultSchema = z.object({
    storageLimited: z.boolean().default(false),
    artifacts: storedArtifacts,
    baselineReports: runObservationFields.baselineReports.or(baselineReportSummariesSchema).default([]),
    preparationFacts: z.record(z.string(), z.unknown()).nullable().default(null),
    resourceChecks: runObservationFields.resourceChecks,
    status: z.enum([ 'passed', 'failed' ]).default('passed'),
    runnerErrors: runObservationFields.runnerErrors.readonly(),
    summary: runObservationFields.summary,
    timings: runObservationFields.timings.strip(),
    perTest: runOutcomeObservationSchema
})
    .transform(function projectHistoryResult({ artifacts, storageLimited, ...outcomes }) {
        return {
            ...outcomes,
            storageLimited: storageLimited || artifacts.some(function hasStorageOmission(artifact) {
                const decoded = runtimeAttachmentArtifactSchema.safeParse(artifact);
                return decoded.success
                    ? hasAttachmentStorageOmission(decoded.data.payload.content)
                    : omittedCaptureSchema.safeParse(artifact).success;
            })
        };
    });
