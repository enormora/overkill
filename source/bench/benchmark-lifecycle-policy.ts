import { z } from 'zod/v4';
import type { BenchmarkLifecyclePolicy, BenchmarkCooldownPolicy } from '../engine/benchmark-result.ts';
import { maximumRetainedSamples } from '../engine/benchmark-limits.ts';

export const runtimeCooldownWindowMilliseconds = 50;
export const runtimeCooldownQuietWindows = 2;
const minimumCooldownMilliseconds = runtimeCooldownWindowMilliseconds * runtimeCooldownQuietWindows;
const maximumCooldownMilliseconds = 60_000;

export const defaultRuntimeCooldownPolicy: Extract<BenchmarkCooldownPolicy, { readonly mode: 'runtime'; }> = Object
    .freeze({
        mode: 'runtime',
        maximumEventLoopUtilization: 0.1,
        timeoutMilliseconds: 1000
    });

export const defaultBenchmarkLifecyclePolicy: BenchmarkLifecyclePolicy = Object.freeze({
    garbageCollection: 'profile-default',
    warmupSamples: 32,
    cooldown: Object.freeze({ mode: 'off' })
});

export const freshProcessLifecyclePolicy: BenchmarkLifecyclePolicy = Object.freeze({
    garbageCollection: 'off',
    warmupSamples: 1,
    cooldown: Object.freeze({ mode: 'off' })
});

const cooldownSchema = z.discriminatedUnion('mode', [
    z.strictObject({ mode: z.literal('off') }),
    z.strictObject({
        mode: z.literal('runtime'),
        maximumEventLoopUtilization: z.number().min(0).max(1),
        timeoutMilliseconds: z.number().int().gt(minimumCooldownMilliseconds).max(maximumCooldownMilliseconds)
    })
]);
const benchmarkLifecyclePolicySchema = z.strictObject({
    garbageCollection: z.enum([ 'off', 'after-sample', 'profile-default' ]),
    warmupSamples: z.number().int().min(0).max(maximumRetainedSamples),
    cooldown: cooldownSchema
});

export function resolveBenchmarkLifecyclePolicy(
    policy: BenchmarkLifecyclePolicy
): BenchmarkLifecyclePolicy {
    const validated = benchmarkLifecyclePolicySchema.parse(policy);
    return Object.freeze({ ...validated, cooldown: Object.freeze(validated.cooldown) });
}
