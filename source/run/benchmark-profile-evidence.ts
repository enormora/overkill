import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { z } from 'zod/v4';
import { workIdentityKey, type WorkId } from '../test-backbone/identity.ts';
import type { BenchmarkProfileKind, BenchmarkProfilePass } from '../engine/benchmark-profiling.ts';

const maximumReasonLength = 512;

export function profileExtension(kind: BenchmarkProfileKind): string {
    return kind === 'cpu' ? 'cpuprofile' : 'heapprofile';
}

export function profileWorkKey(work: WorkId): string {
    return createHash('sha256').update(workIdentityKey(work)).digest('hex');
}

export function profileLocation(pass: BenchmarkProfilePass, work: WorkId): string {
    return join(pass.directory, profileWorkKey(work));
}

export function describeProfileFailure(error: unknown): string {
    return error instanceof Error ? error.message.slice(0, maximumReasonLength) : 'Benchmark profiling failed.';
}

const target = z.strictObject({
    kind: z.enum([ 'worker', 'supervised-process', 'node-child' ]),
    pid: z.number().int().positive(),
    threadId: z.number().int().nonnegative(),
    nodeVersion: z.string()
});
const window = z.strictObject({
    elapsedMilliseconds: z.number().nonnegative(),
    limitMilliseconds: z.number().positive()
});
export const benchmarkProfileOutcomeSchema = z.discriminatedUnion('status', [
    z.strictObject({ status: z.literal('unavailable'), reason: z.string() }),
    z.strictObject({ status: z.literal('captured'), target, window, path: z.string() }),
    z.strictObject({ status: z.literal('incomplete'), target, window, path: z.string().nullable(), reason: z.string() })
]);
