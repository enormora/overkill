import { z } from 'zod/v4';
import { leaksNotChecked, type RunResult, type RunnerError } from '../engine/run-result.ts';
import { sourceLocationsSchema, caseIdSchema, workIdSchema } from '../test-backbone/identity-schema.ts';
import { resourceCheckSnapshotSchema, testOutcomeSchema } from '../engine/assertion-result-schema.ts';
import { runnerErrorSchema } from '../engine/runner-error-schema.ts';
import { baselineReportsSchema } from './baseline-report-schema.ts';
import { propertyEvidenceSchema } from './property-evidence-schema.ts';
import { runArtifactSchema, testAttemptSchema, verdictSchema } from './run-artifact-schema.ts';
import { leakDiagnosticsSchema, processUsageSchema, runTimingsSchema } from './run-runtime-schema.ts';
import { benchmarkResultSchema } from './benchmark-result-schema.ts';

const perTestSchema = z.strictObject({
    property: propertyEvidenceSchema.nullable().default(null),
    benchmark: benchmarkResultSchema.nullable().default(null),
    attempts: z.tuple([ testAttemptSchema ]).rest(testAttemptSchema),
    retried: z.strictObject({ attempts: z.number(), finalVerdict: verdictSchema }).nullable(),
    definitionLocations: sourceLocationsSchema,
    id: caseIdSchema,
    outcome: testOutcomeSchema.nullable(),
    verdict: verdictSchema,
    workId: workIdSchema,
    durationMicroseconds: z.number()
});
const componentVersionSchema = z.strictObject({ name: z.string(), version: z.string().nullable() });
const resourceVersionsSchema = z.strictObject({ resource: z.string(), components: z.array(componentVersionSchema) });
const diagnosticFields = {
    resourceChecks: z.array(resourceCheckSnapshotSchema).default([]),
    artifacts: z.array(runArtifactSchema),
    perTest: z.array(perTestSchema),
    runnerErrors: z.array(runnerErrorSchema)
};
export const runDiagnosticsSchema: z.ZodType<
    Pick<RunResult, 'artifacts' | 'perTest' | 'resourceChecks' | 'runnerErrors'>
> = z
    .strictObject(diagnosticFields);
const runSummarySchema = z.strictObject({
    crashed: z.number(),
    defined: z.number(),
    discovered: z.number(),
    failed: z.number(),
    inconclusive: z.number(),
    passed: z.number(),
    planned: z.number(),
    processExhausted: z.number(),
    runtimePolicy: z.number(),
    skipped: z.number()
});

export const runOutcomeObservationSchema = z
    .array(
        diagnosticFields
            .perTest
            .element
            .pick({
                benchmark: true,
                workId: true,
                verdict: true,
                durationMicroseconds: true
            })
            .strip()
            .extend({ durationMicroseconds: z.number().nonnegative() })
    )
    .readonly();
export const runObservationFields = {
    resourceChecks: diagnosticFields.resourceChecks,
    resourceVersions: z.array(resourceVersionsSchema).default([]),
    runnerErrors: z.array(runnerErrorSchema),
    baselineReports: baselineReportsSchema,
    summary: runSummarySchema,
    timings: runTimingsSchema.pick({ summary: true })
};

const bySuiteSchema = z.record(
    z.string(),
    z.strictObject({ discovered: z.number(), executed: z.number(), planned: z.number() })
);
const orphansSchema = z.array(
    z.strictObject({
        definitionLocations: sourceLocationsSchema,
        file: z.string().nullable(),
        kind: z.enum([ 'suite', 'table', 'test' ]),
        title: z.string()
    })
);
export const runResultSchema: z.ZodType<RunResult> = z.strictObject({
    ...diagnosticFields,
    ...runObservationFields,
    preparationFacts: z.record(z.string(), z.json()).nullable(),
    bySuite: bySuiteSchema,
    leakDiagnostics: leakDiagnosticsSchema.default(leaksNotChecked('The record does not mention leak checks.')),
    orphans: orphansSchema,
    planStatus: z.enum([ 'empty-selection', 'empty-shard', 'planned' ]),
    processUsage: processUsageSchema.nullable(),
    status: z.enum([ 'failed', 'passed' ]),
    timings: runTimingsSchema
});

export function parseRunResult(value: unknown): RunResult {
    return runResultSchema.parse(value);
}

export function parseRunnerError(value: unknown): RunnerError {
    return runnerErrorSchema.parse(value);
}
