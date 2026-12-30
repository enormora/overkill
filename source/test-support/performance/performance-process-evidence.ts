import { readFile } from 'node:fs/promises';
import { availableMetric, type BenchmarkMetrics, type MetricReading } from '@overkill-dev/test/bench';
import { z } from 'zod/v4';

const usageSchema = z.strictObject({
    userMicroseconds: z.number().int().nonnegative(),
    systemMicroseconds: z.number().int().nonnegative(),
    peakResidentBytes: z.number().int().nonnegative(),
    sampledResidentBytes: z.number().int().nonnegative()
});

const warmBatchSchema = z.strictObject({
    wallMicroseconds: z.number().int().nonnegative(),
    cpuMicroseconds: z.number().int().nonnegative(),
    retainedObjectBytes: z.number().int().nonnegative()
});

export async function readCommandUsage(path: string): Promise<z.output<typeof usageSchema>> {
    return usageSchema.parse(JSON.parse(await readFile(path, 'utf8')));
}

export function reading(value: number, unit: 'bytes' | 'microseconds', collector: string): MetricReading {
    return availableMetric(value, { collector, scope: 'custom', unit });
}

export async function readWarmBatch(path: string): Promise<BenchmarkMetrics> {
    const { wallMicroseconds, cpuMicroseconds, retainedObjectBytes } = warmBatchSchema.parse(
        JSON.parse(await readFile(path, 'utf8'))
    );
    return {
        warmWallMicroseconds: reading(wallMicroseconds, 'microseconds', 'warm-engine-batch-v1'),
        warmCpuMicroseconds: reading(cpuMicroseconds, 'microseconds', 'warm-engine-batch-v1'),
        retainedObjectBytes: reading(retainedObjectBytes, 'bytes', 'post-gc-object-growth-v1')
    };
}
