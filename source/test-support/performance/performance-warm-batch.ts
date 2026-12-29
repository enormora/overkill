import { writeFile } from 'node:fs/promises';
import { processCpuCollector, measurementStrategy, type Measured } from '../../packages/test/bench.entry-point.ts';
import { createMeasurementSample } from '../../bench/measurement-region.ts';

const batchSize = 24;
const strategy = measurementStrategy([ processCpuCollector() ]);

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

async function measureRetainedHeap(
    executeWarmBatch: () => Promise<void>,
    collectGarbage: NonNullable<typeof globalThis.gc>
): Promise<number> {
    collectGarbage();
    const initialHeap = process.memoryUsage().heapUsed;
    await executeWarmBatch();
    collectGarbage();
    return Math.max(0, process.memoryUsage().heapUsed - initialHeap);
}

async function writeWarmReadings(
    path: string,
    metrics: Measured<unknown>['metrics'],
    retainedHeapBytes: number
): Promise<void> {
    const wall = metrics.durationMicroseconds;
    const cpu = metrics.processCpuTotalMicroseconds;
    if (wall.availability !== 'available' || cpu?.availability !== 'available') {
        throw new Error('Expected elapsed and CPU readings for the warm batch.');
    }
    const readings = {
        wallMicroseconds: Math.floor(wall.value),
        cpuMicroseconds: cpu.value,
        retainedHeapBytes
    };
    await writeFile(path, JSON.stringify(readings), { flag: 'wx' });
}

export async function measureWarmBatch<Result>(
    run: () => Promise<Result>,
    verify: (result: Result) => void,
    signal: AbortSignal,
    evidencePath: string
): Promise<Result> {
    const { gc: collectGarbage } = globalThis;
    if (collectGarbage === undefined) {
        throw new Error('Warm batch measurement requires exposed garbage collection.');
    }
    const measured = await measureBatch(run, verify, signal);
    const retainedHeapBytes = await measureRetainedHeap(async function executeWarmBatch() {
        await executeBatch(run, verify);
    }, collectGarbage);
    await writeWarmReadings(evidencePath, measured.metrics, retainedHeapBytes);
    return measured.value;
}
