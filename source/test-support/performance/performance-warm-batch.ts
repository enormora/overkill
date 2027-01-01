import { writeFile } from 'node:fs/promises';
import { getHeapSpaceStatistics, type HeapSpaceInfo } from 'node:v8';
import { processCpuCollector, type Measured } from '../../packages/test/bench.entry-point.ts';
import { measurementStrategy } from '../../bench/measurement-strategy.ts';
import { createMeasurementSample } from '../../bench/measurement-region.ts';

const batchSize = 24;
const strategy = measurementStrategy([ processCpuCollector() ]);
const compiledCodeSpaces = new Set([
    'code_space',
    'code_large_object_space',
    'trusted_space',
    'trusted_large_object_space'
]);

export function countObjectBytes(
    spaces: readonly Pick<HeapSpaceInfo, 'space_name' | 'space_used_size'>[]
): number {
    return spaces.reduce(function addObjectSpace(total, space) {
        return compiledCodeSpaces.has(space.space_name) ? total : total + space.space_used_size;
    }, 0);
}

async function executeBatch<Result>(run: () => Promise<Result>, verify: (result: Result) => void): Promise<Result> {
    let result = await run();
    verify(result);
    for (let index = 1; index < batchSize; index += 1) {
        result = await run();
        verify(result);
    }
    return result;
}

async function measureBatch<Result>(
    run: () => Promise<Result>,
    verify: (result: Result) => void,
    signal: AbortSignal
): Promise<Measured<Result>> {
    const region = createMeasurementSample(strategy, signal);
    try {
        const measured = await region.sample.measure(batchSize, async function execute() {
            return await executeBatch(run, verify);
        });
        region.ensureMeasured();
        return measured;
    } finally {
        await region.dispose();
    }
}

async function writeWarmReadings(
    path: string,
    metrics: Measured<unknown>['metrics'],
    retainedObjectBytes: number
): Promise<void> {
    const wall = metrics.durationMicroseconds;
    const cpu = metrics.processCpuTotalMicroseconds;
    if (wall.availability !== 'available' || cpu?.availability !== 'available') {
        throw new Error('Expected elapsed and CPU readings for the warm batch.');
    }
    const readings = {
        wallMicroseconds: Math.floor(wall.value),
        cpuMicroseconds: cpu.value,
        retainedObjectBytes
    };
    await writeFile(path, JSON.stringify(readings), { flag: 'wx' });
}

export async function measureWarmBatch<Result>(
    run: () => Promise<Result>,
    verify: (result: Result) => void,
    signal: AbortSignal,
    evidencePath: string
): Promise<Result> {
    if (globalThis.gc === undefined) {
        throw new Error('Warm batch measurement requires exposed garbage collection.');
    }
    globalThis.gc();
    const initialObjectBytes = countObjectBytes(getHeapSpaceStatistics());
    const measured = await measureBatch(run, verify, signal);
    globalThis.gc();
    const retainedObjectBytes = countObjectBytes(getHeapSpaceStatistics()) - initialObjectBytes;
    await writeWarmReadings(evidencePath, measured.metrics, Math.max(0, retainedObjectBytes));
    return measured.value;
}
