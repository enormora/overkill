import { z } from 'zod';

const defaultMaintenanceBudget = 100;
const defaultRunBytes = 67_108_864;
const defaultStoreBytes = 1_073_741_824;
const defaultDetailedRunLimit = 20;
const defaultSuccessfulArtifactRunLimit = 5;
const defaultFailingArtifactRetentionDays = 7;
const defaultLockTimeout = 5000;
const defaultObservationLimit = 20;
const defaultSummaryLimit = 500;
const defaultRetentionDays = 90;
const defaultStaleLock = 120_000;
const byteCeilingSchema = z.number().int().positive().nullable();
export const historyPolicySchema = z
    .strictObject({
        automaticMaintenanceBudgetMilliseconds: z.number().int().nonnegative().default(defaultMaintenanceBudget),
        maxRunBytes: byteCeilingSchema.default(defaultRunBytes),
        maxStoreBytes: byteCeilingSchema.default(defaultStoreBytes),
        detailedRunLimit: z.number().int().nonnegative().default(defaultDetailedRunLimit),
        successfulArtifactRunLimit: z.number().int().nonnegative().default(defaultSuccessfulArtifactRunLimit),
        failingArtifactRetentionDays: z.number().nonnegative().default(defaultFailingArtifactRetentionDays),
        lockTimeoutMilliseconds: z.number().int().nonnegative().default(defaultLockTimeout),
        observationsPerIdentity: z.number().int().positive().default(defaultObservationLimit),
        runSummaryLimit: z.number().int().positive().default(defaultSummaryLimit),
        runSummaryRetentionDays: z.number().positive().default(defaultRetentionDays),
        staleIdentityRetentionDays: z.number().positive().default(defaultRetentionDays),
        staleLockMilliseconds: z.number().int().min(defaultLockTimeout).default(defaultStaleLock)
    })
    .readonly();

export type HistoryPolicy = z.output<typeof historyPolicySchema>;
export const defaultHistoryPolicy = historyPolicySchema.parse({});

export type ProjectHistoryPolicy = z.input<typeof historyPolicySchema>;

export const runtimeStateDirectorySchema = z.union([
    z.string().min(1),
    z.strictObject({ directory: z.string().min(1), projectNamespace: z.string().min(1) }).readonly()
]);

export type RuntimeStateDirectory = z.output<typeof runtimeStateDirectorySchema> | null;
