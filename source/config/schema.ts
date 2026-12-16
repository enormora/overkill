import { z } from 'zod/v4';
import { isDefinedTestFamily, type DefinedTestFamily } from '../engine/test-family.ts';
import {
    defaultPropertyPolicy,
    resolvePropertySettings,
    propertySettingsSchema
} from '../engine/property-policy.ts';
import { attachmentLimitsSchema, failureArtifactPolicySchema } from './evidence-policy.ts';
import { reporterSchema, outputRendererSchema } from './reporting-schema.ts';
import { propertyCorpusPolicySchema } from './property-corpus.ts';
import { historyPolicySchema, runtimeStateDirectorySchema } from './history-policy.ts';
import { benchmarkHostPolicySchema } from './benchmark-host.ts';
import { performanceBaselinePolicySchema, ordinaryBaselinePolicySchema } from './baseline-policy.ts';
import {
    coveragePolicySchema,
    type ProjectCoverageOutput as CoverageOutput,
    type ProjectCoveragePolicy as CoveragePolicy,
    type ProjectCoverageSources as CoverageSources,
    type ProjectCoverageThresholds as CoverageThresholds
} from './coverage-schema.ts';

export const loaderSchema = z
    .strictObject({
        sourceMaps: z.boolean(),
        stripMode: z.literal('strip-only')
    })
    .readonly();

const positiveSafeIntegerSchema = z.number().refine(function isPositiveSafeInteger(value) {
    return Number.isSafeInteger(value) && value > 0;
}, 'must be a positive safe integer');

const maxConcurrencySchema = z.union([ positiveSafeIntegerSchema, z.literal('unlimited') ]);

const integrationRetryPolicySchema = z
    .strictObject({
        artifacts: z.optional(z.enum([ 'first-failure-and-final', 'last-failure-and-final', 'all' ])),
        maxAttempts: positiveSafeIntegerSchema
    })
    .readonly();

export type ProjectIntegrationRetryPolicy = z.infer<typeof integrationRetryPolicySchema>;

const fileGlobSchema = z.string();

const profileFilePatternsSchema = z
    .strictObject({
        exclude: z.optional(z.array(fileGlobSchema).readonly()),
        include: z.tuple([ fileGlobSchema ]).rest(fileGlobSchema).readonly(),
        sets: z.optional(z.never())
    })
    .readonly();

const profileFileSetSchema = z
    .strictObject({
        exclude: z.optional(z.array(fileGlobSchema).readonly()),
        include: z.tuple([ fileGlobSchema ]).rest(fileGlobSchema).readonly()
    })
    .readonly();

const profileFileSetsSchema = z
    .strictObject({
        exclude: z.optional(z.never()),
        include: z.optional(z.never()),
        sets: z.record(z.string(), profileFileSetSchema).readonly()
    })
    .readonly();

export const profileFilesSchema = z.union([ profileFilePatternsSchema, profileFileSetsSchema ]).readonly();

export const processBudgetsSchema = z
    .strictObject({
        activeResourceCount: z.optional(z.nullable(positiveSafeIntegerSchema)),
        javaScriptEngineHeapBytes: z.optional(z.nullable(positiveSafeIntegerSchema)),
        residentSetBytes: z.optional(z.nullable(positiveSafeIntegerSchema)),
        residentSetGrowthBytesPerSecond: z.optional(z.nullable(positiveSafeIntegerSchema))
    })
    .readonly();

const measuredProcessUsageSchema = z
    .strictObject({
        budgets: z.optional(processBudgetsSchema),
        measure: z.literal(true),
        samplingIntervalMilliseconds: z.optional(positiveSafeIntegerSchema)
    })
    .readonly();

const unmeasuredProcessUsageSchema = z
    .strictObject({
        measure: z.optional(z.literal(false))
    })
    .readonly();

export const processUsageSchema = z.union([ measuredProcessUsageSchema, unmeasuredProcessUsageSchema ]);

export const timeoutSchema = z
    .strictObject({
        collectionMilliseconds: z.optional(positiveSafeIntegerSchema),
        hardMilliseconds: z.optional(positiveSafeIntegerSchema),
        softMilliseconds: z.optional(positiveSafeIntegerSchema)
    })
    .readonly();

const timingCollectionModeSchema = z.union([
    z.literal('precise'),
    z.literal('summary')
]);

export const timingProfilePolicySchema = z
    .strictObject({
        collection: timingCollectionModeSchema
    })
    .readonly();

const schedulingSchema = z.optional(z.union([ z.literal('concurrent'), z.literal('serial') ]));
const microtestExecutionVariantSchema = z
    .strictObject({
        maxConcurrency: z.optional(maxConcurrencySchema),
        processModel: z.literal('in-process'),
        scheduling: schedulingSchema
    });
const scheduling2Schema = z.optional(z.union([ z.literal('concurrent'), z.literal('serial') ]));
const microtestExecutionVariant2Schema = z
    .strictObject({
        maxConcurrency: z.optional(maxConcurrencySchema),
        processModel: z.literal('supervised-process'),
        scheduling: scheduling2Schema
    });
export const microtestExecutionSchema = z.discriminatedUnion('processModel', [
    microtestExecutionVariantSchema
        .readonly(),
    microtestExecutionVariant2Schema
        .readonly()
]);

const workerLifecycleSchema = z.union([
    z.literal('fresh-worker-per-unit'),
    z.literal('reuse')
]);

const workerPoolAssignmentPolicySchema = z.union([
    z.literal('case-count-balanced'),
    z.literal('duration-history-balanced'),
    z.literal('stable')
]);

const workerPoolDispatchPolicySchema = z.union([
    z.literal('dynamic-lease'),
    z.literal('static-assignment')
]);

const workerPoolHedgingSchema = z.discriminatedUnion('mode', [
    z
        .strictObject({
            mode: z.literal('off')
        })
        .readonly(),
    z
        .strictObject({
            durationMultiplier: z.number().min(1).refine(Number.isFinite),
            minimumDelayMilliseconds: positiveSafeIntegerSchema,
            mode: z.literal('on')
        })
        .readonly()
]);

const workGroupGranularitySchema = z.union([
    z.literal('case'),
    z.literal('file'),
    z.literal('group')
]);

const workGroupOrderSchema = z.union([
    z.literal('lexical'),
    z.literal('plan'),
    z.literal('profile-default'),
    z.literal('seeded')
]);

const workGroupSchedulingSchema = z.union([
    z.literal('concurrent'),
    z.literal('profile-default'),
    z.literal('serial')
]);

const workGroupWorkerLifecycleSchema = z.union([
    z.literal('fresh-worker-per-unit'),
    z.literal('profile-default'),
    z.literal('reuse')
]);

export const workGroupSchema = z
    .strictObject({
        caseWeight: z.optional(positiveSafeIntegerSchema),
        fileSets: z.tuple([ z.string() ]).rest(z.string()).readonly(),
        granularity: z.optional(workGroupGranularitySchema),
        name: z.string(),
        order: z.optional(workGroupOrderSchema),
        scheduling: z.optional(workGroupSchedulingSchema),
        workerLifecycle: z.optional(workGroupWorkerLifecycleSchema)
    })
    .readonly();

const unmatchedSchema = z.optional(z.union([ z.literal('file'), z.literal('reject') ]));
const groupSchema = z
    .strictObject({
        groups: z.tuple([ workGroupSchema ]).rest(workGroupSchema).readonly(),
        mode: z.literal('group'),
        unmatched: unmatchedSchema
    });
const workDistributionSchema = z.discriminatedUnion('mode', [
    z
        .strictObject({
            mode: z.literal('file')
        })
        .readonly(),
    z
        .strictObject({
            mode: z.literal('case')
        })
        .readonly(),
    groupSchema
        .readonly()
]);

const workerPoolExecutionFields = {
    assignmentPolicy: z.optional(workerPoolAssignmentPolicySchema),
    dispatchPolicy: z.optional(workerPoolDispatchPolicySchema),
    hedging: z.optional(workerPoolHedgingSchema),
    maxConcurrency: z.optional(maxConcurrencySchema),
    maxWorkers: z.optional(positiveSafeIntegerSchema),
    processModel: z.literal('worker-pool'),
    scheduling: z.optional(z.enum([ 'concurrent', 'serial' ])),
    workDistribution: z.optional(workDistributionSchema),
    workerLifecycle: z.optional(workerLifecycleSchema)
};

const integrationExecutionVariantSchema = z
    .strictObject({
        maxConcurrency: z.optional(maxConcurrencySchema),
        processModel: z.literal('supervised-process'),
        scheduling: z.optional(z.enum([ 'concurrent', 'serial' ]))
    });
export const integrationExecutionSchema = z.discriminatedUnion('processModel', [
    integrationExecutionVariantSchema
        .readonly(),
    z.strictObject(workerPoolExecutionFields).readonly()
]);

const benchmarkAdmissionFields = {
    maxConcurrency: z.optional(z.literal(1)),
    scheduling: z.optional(z.literal('serial'))
};

const hedgingSchema = z.optional(z.strictObject({ mode: z.literal('off') }).readonly());
const benchmarkExecutionVariantSchema = z
    .strictObject({
        ...workerPoolExecutionFields,
        ...benchmarkAdmissionFields,
        hedging: hedgingSchema
    });
const benchmarkExecutionSchema = z.discriminatedUnion('processModel', [
    z.strictObject({ ...benchmarkAdmissionFields, processModel: z.literal('supervised-process') }).readonly(),
    benchmarkExecutionVariantSchema
        .readonly()
]);

const runRecordsSchema = z.optional(z.strictObject({ persist: z.enum([ 'on-demand', 'always' ]) }));
export const microtestProfileSchema = z
    .strictObject({
        baselines: z.optional(ordinaryBaselinePolicySchema),
        coverage: z.optional(coveragePolicySchema),
        execution: z.optional(microtestExecutionSchema),
        files: z.optional(profileFilesSchema),
        reporters: z.optional(z.tuple([ reporterSchema ]).rest(reporterSchema).readonly()),
        processUsage: z.optional(processUsageSchema),
        testFamily: z.literal('microtest'),
        runRecords: runRecordsSchema,
        failureArtifacts: failureArtifactPolicySchema,
        timings: z.optional(timingProfilePolicySchema),
        timeouts: z.optional(timeoutSchema)
    })
    .readonly();

export type ProjectAttachmentLimits = z.input<typeof attachmentLimitsSchema>;

const runRecords2Schema = z.optional(z.strictObject({ persist: z.enum([ 'on-demand', 'always' ]) }));
export const integrationProfileSchema = z
    .strictObject({
        property: z.optional(propertySettingsSchema),
        baselines: z.optional(ordinaryBaselinePolicySchema),
        attachments: attachmentLimitsSchema,
        execution: z.optional(integrationExecutionSchema),
        files: profileFilesSchema,
        reporters: z.optional(z.tuple([ reporterSchema ]).rest(reporterSchema).readonly()),
        retries: z.optional(integrationRetryPolicySchema),
        processUsage: z.optional(processUsageSchema),
        testFamily: z.literal('integration'),
        runRecords: runRecords2Schema,
        failureArtifacts: failureArtifactPolicySchema,
        timings: z.optional(timingProfilePolicySchema),
        timeouts: z.optional(timeoutSchema)
    })
    .readonly();

const runRecords3Schema = z.optional(z.strictObject({ persist: z.enum([ 'on-demand', 'always' ]) }));
const benchmarkProfileSchema = z
    .strictObject({
        garbageCollection: z.enum([ 'off', 'after-sample' ]).default('off'),
        host: benchmarkHostPolicySchema.prefault({}),
        baselines: performanceBaselinePolicySchema.default({ adapters: [], directory: 'test-baselines' }),
        attachments: attachmentLimitsSchema,
        execution: z.optional(benchmarkExecutionSchema),
        files: profileFilesSchema,
        reporters: z.optional(z.tuple([ reporterSchema ]).rest(reporterSchema).readonly()),
        processUsage: z.optional(processUsageSchema),
        testFamily: z.literal('benchmark'),
        runRecords: runRecords3Schema,
        failureArtifacts: failureArtifactPolicySchema,
        timings: z.optional(timingProfilePolicySchema),
        timeouts: z.optional(timeoutSchema)
    })
    .readonly();

export type ProjectBenchmarkProfileConfig = z.input<typeof benchmarkProfileSchema>;

const runRecords4Schema = z.optional(z.strictObject({ persist: z.enum([ 'on-demand', 'always' ]) }));
export const propertyProfileSchema = z
    .strictObject({
        baselines: z.optional(ordinaryBaselinePolicySchema),
        corpus: propertyCorpusPolicySchema,
        execution: z.optional(microtestExecutionSchema),
        files: profileFilesSchema,
        reporters: z.optional(z.tuple([ reporterSchema ]).rest(reporterSchema).readonly()),
        processUsage: z.optional(processUsageSchema),
        property: propertySettingsSchema.default({}).transform(function resolveProfilePropertyPolicy(settings) {
            return resolvePropertySettings(defaultPropertyPolicy, settings);
        }),
        testFamily: z.literal('property'),
        runRecords: runRecords4Schema,
        failureArtifacts: failureArtifactPolicySchema,
        timings: z.optional(timingProfilePolicySchema),
        timeouts: z.optional(timeoutSchema)
    })
    .readonly();

export type ProjectPropertyProfileConfig = z.input<typeof propertyProfileSchema>;

const runRecords5Schema = z.optional(z.strictObject({ persist: z.enum([ 'on-demand', 'always' ]) }));
export const familyProfileSchema = z
    .strictObject({
        testFamily: z.custom<DefinedTestFamily>(isDefinedTestFamily, 'Import a defined test family for testFamily.'),
        settings: z.unknown(),
        files: profileFilesSchema,
        execution: z.optional(z.union([ microtestExecutionSchema, integrationExecutionSchema ])),
        reporters: z.optional(z.tuple([ reporterSchema ]).rest(reporterSchema).readonly()),
        processUsage: z.optional(processUsageSchema),
        failureArtifacts: failureArtifactPolicySchema,
        timings: z.optional(timingProfilePolicySchema),
        timeouts: z.optional(timeoutSchema),
        runRecords: runRecords5Schema
    })
    .readonly();

export type ProjectDefinedFamilyProfile = z.input<typeof familyProfileSchema>;

const builtinProfileSchema = z.discriminatedUnion('testFamily', [
    benchmarkProfileSchema,
    integrationProfileSchema,
    microtestProfileSchema,
    propertyProfileSchema
]);

function isFamilyProfileInput(input: unknown): boolean {
    return typeof input === 'object' && input !== null && typeof Reflect.get(input, 'testFamily') === 'object';
}

const profileSchema = z.unknown().transform(function parseProfile(input, context) {
    const schema = isFamilyProfileInput(input) ? familyProfileSchema : builtinProfileSchema;
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
        parsed.error.issues.forEach(function reportIssue(issue) {
            context.addIssue({ ...issue });
        });
        return z.NEVER;
    }
    return parsed.data;
});

const profilesSchema = z.record(z.string(), profileSchema).readonly();

export const projectConfigSchema = z
    .strictObject({
        history: z.optional(historyPolicySchema.unwrap().partial()),
        loader: z.optional(loaderSchema),
        outputRenderer: z.optional(outputRendererSchema),
        profiles: z.optional(profilesSchema),
        reporters: z.optional(z.tuple([ reporterSchema ]).rest(reporterSchema).readonly()),
        runtimeStateDir: runtimeStateDirectorySchema.optional()
    })
    .readonly();

export type ProjectProcessBudgets = z.infer<typeof processBudgetsSchema>;
export type ProjectCoverageOutput = CoverageOutput;
export type ProjectCoveragePolicy = CoveragePolicy;
export type ProjectCoverageSources = CoverageSources;
export type ProjectCoverageThresholds = CoverageThresholds;
export type ProjectProfileFiles = z.infer<typeof profileFilesSchema>;
export type ProjectMeasuredProcessUsage = z.infer<typeof measuredProcessUsageSchema>;
export type ProjectUnmeasuredProcessUsage = z.infer<typeof unmeasuredProcessUsageSchema>;
export type ProjectProcessUsageConfig = z.infer<typeof processUsageSchema>;
export type ProjectTimingProfilePolicy = z.infer<typeof timingProfilePolicySchema>;
export type ProjectTimeoutConfig = z.infer<typeof timeoutSchema>;
export type ProjectIntegrationExecution = z.infer<typeof integrationExecutionSchema>;
export type ProjectWorkerPoolExecution = Extract<
    ProjectIntegrationExecution,
    { readonly processModel: 'worker-pool'; }
>;

export function workerPoolProjectExecution(
    execution: ProjectIntegrationExecution | undefined
): ProjectWorkerPoolExecution | null {
    return execution?.processModel === 'worker-pool' ? execution : null;
}
export type ProjectIntegrationProfileConfig = z.infer<typeof integrationProfileSchema>;
export type ProjectMicrotestExecution = z.infer<typeof microtestExecutionSchema>;
export type ProjectMicrotestProfileConfig = z.input<typeof microtestProfileSchema>;
export type Config = z.infer<typeof projectConfigSchema>;

export type ParsedPropertyProfileConfig = z.output<typeof propertyProfileSchema>;
