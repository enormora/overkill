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
