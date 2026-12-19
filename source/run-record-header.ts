import path from 'node:path';
import { z } from 'zod/v4';

const absoluteLocation = z.string().refine(function isAbsolute(location) {
    return path.posix.isAbsolute(location) || path.win32.isAbsolute(location);
});

export const runOriginSchema = z.strictObject({
    project: z.uuid(),
    checkout: z.uuid(),
    cwd: absoluteLocation,
    projectRoot: absoluteLocation,
    worktree: absoluteLocation,
    branch: z.string().nullable(),
    revision: z.string().nullable()
});

export type RunOrigin = Readonly<z.output<typeof runOriginSchema>>;

export const priorRunRecordVersion = 2;
export const currentRunRecordVersion = 3;
export const supportedRunRecordVersionSchema = z.literal([ 1, priorRunRecordVersion, currentRunRecordVersion ]);
export type RunRecordVersion = z.output<typeof supportedRunRecordVersionSchema>;

export type RunRecordHeader<Kind extends 'merged' | 'mutation' | 'single'> = {
    readonly version: RunRecordVersion;
    readonly kind: Kind;
    readonly id: string;
    readonly startedAt: string;
    readonly status: 'completed' | 'interrupted' | 'started';
    readonly detail: 'compact' | 'detailed';
};

export const durationMetadataSchema = z
    .strictObject({
        processModel: z.union([
            z.literal('in-process'),
            z.literal('supervised-process'),
            z.literal('worker-pool')
        ]),
        profile: z.string(),
        scheduling: z.union([ z.literal('concurrent'), z.literal('serial') ]),
        testFamily: z.string(),
        workerLifecycle: z.union([ z.literal('fresh-worker-per-unit'), z.literal('reuse') ]).nullable()
    })
    .readonly();

export const outcomeSourcesSchema = z.array(z.strictObject({
    checkout: runOriginSchema.shape.checkout.nullable(),
    outcomeCount: z.number().int().nonnegative(),
    metadata: durationMetadataSchema
}))
    .readonly()
    .nullable()
    .default(null);

export type OutcomeSources = z.output<typeof outcomeSourcesSchema>;

type OutcomeSourceRecord = {
    readonly origins: readonly { readonly checkout: string; }[];
    readonly outcomeSources: OutcomeSources;
    readonly lineage?: readonly unknown[] | undefined;
    readonly result: { readonly perTest: readonly unknown[]; };
};
export function hasValidOutcomeSources(record: OutcomeSourceRecord): boolean {
    const { origins, outcomeSources, result } = record;
    if (outcomeSources === null) {
        return true;
    }
    const checkouts = new Set(origins.map(function (origin) {
        return origin.checkout;
    }));
    const ancestryMatches = record.lineage === undefined || outcomeSources.length === record.lineage.length;
    const knownCheckouts = outcomeSources.every(function (source) {
        return source.checkout === null || checkouts.has(source.checkout);
    });
    const retainedOutcomes = outcomeSources.reduce(function (total, source) {
        return total + source.outcomeCount;
    }, 0);
    return ancestryMatches && knownCheckouts && retainedOutcomes === result.perTest.length;
}
