import { access, mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
    benchmark,
    defaultBenchmarkLifecyclePolicy,
    defaultSamplingPolicy,
    suite,
    type SynchronousMeasure,
    type WorkloadBenchmarkDefinition,
    type WorkloadParameters
} from '../../../packages/bench/bench.entry-point.ts';
import { authorBenchmark } from '../../../bench/benchmark-authoring.ts';
import { functionMeasurement } from '../../../bench/function-measurement.ts';
import { defineResource, withResource } from '../../../packages/test/resources.entry-point.ts';

const barrier = defineResource({
    name: 'placementBarrier',
    scope: 'per-run',
    requirements: [],
    async acquire() {
        return await mkdtemp(join(tmpdir(), 'overkill-benchmark-barrier-'));
    },
    async dispose(directory) {
        await rm(directory, { recursive: true, force: true });
    },
    serializeHandle(directory) {
        return directory;
    },
    deserializeHandle(directory: string) {
        return directory;
    }
});

async function waitForPeer(directory: string, name: string, signal: AbortSignal): Promise<void> {
    await writeFile(join(directory, name), 'ready');
    const peer = join(directory, name === 'left' ? 'right' : 'left');
    while (true) {
        try {
            await access(peer);
            return;
        } catch (error) {
            if (!(error instanceof Error) || Reflect.get(error, 'code') !== 'ENOENT') {
                throw error;
            }
        }
        await delay(5, undefined, { signal });
    }
}

const placementSamples = 8;

type PlacementDefinition = WorkloadBenchmarkDefinition<
    SynchronousMeasure,
    { readonly outputBytes: number; },
    string,
    WorkloadParameters
>;

function placementDefinition(title: string, overlap: boolean): PlacementDefinition {
    return {
        title,
        sampling: { ...defaultSamplingPolicy, minimumSamples: placementSamples, maximumSamples: placementSamples },
        lifecycle: { garbageCollection: 'off', warmupSamples: 0, cooldown: { mode: 'off' } },
        workloads: [
            { name: 'left', parameters: {}, budgets: { outputBytes: { maximum: 200 } } },
            { name: 'right', parameters: {}, budgets: { outputBytes: { maximum: 200 } } }
        ],
        run: withResource(
            barrier,
            async function (context) {
                const measured = await context.measure(async function () {
                    const directory = context.resources.placementBarrier;
                    if (overlap) {
                        await waitForPeer(directory, context.workload.name, context.signal);
                    } else {
                        const lock = join(directory, 'exclusive');
                        const handle = await open(lock, 'wx');
                        try {
                            await delay(1, undefined, { signal: context.signal });
                        } finally {
                            await handle.close();
                            await rm(lock);
                        }
                    }
                    return 100;
                });
                return { outputBytes: measured.value };
            }
        )
    };
}

function sizeBenchmark(definition: PlacementDefinition) {
    return authorBenchmark(definition, {
        kind: 'artifact-size',
        measurement: functionMeasurement({}),
        lifecycle: defaultBenchmarkLifecyclePolicy,
        sampling: defaultSamplingPolicy
    });
}

export const testNode = suite('benchmark placement', [
    sizeBenchmark(placementDefinition('parallel sizes', true)),
    sizeBenchmark(placementDefinition('serial sizes', false)),
    benchmark(placementDefinition('sensitive work', false))
]);
