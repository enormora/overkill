import { createRequire } from 'node:module';
import type { ResourceLimits } from 'node:worker_threads';
import type { RunProcessUsageTracker } from '../engine/process-usage.ts';
import type { RunnerError } from '../engine/run-result.ts';
import type { WorkerPoolHostOutputSink } from './run-orchestrator-dependencies.ts';

type TinypoolFilledOptions = {
    readonly isolateWorkers: boolean;
    readonly maxThreads: number;
};

type TinypoolRunOptions = {
    readonly name: string;
    readonly signal: AbortSignal;
    readonly transferList: readonly unknown[];
};

type ProcessUsageTrackerOptions = {
    readonly samplingIntervalMilliseconds: number;
};

type TinypoolOptions = {
    readonly concurrentTasksPerWorker: number;
    readonly filename: string;
    readonly isolateWorkers: boolean;
    readonly maxThreads: number;
    readonly minThreads: number;
    readonly runtime: 'worker_threads';
    readonly resourceLimits: ResourceLimits;
    readonly useAtomics: boolean;
};

type TinypoolWorker = {
    readonly threadId: number;
    readonly emit: (event: 'error', error: Error) => boolean;
    readonly once: (event: 'exit', listener: (code: unknown) => void) => unknown;
};

export type TinypoolInstance = {
    readonly threads: readonly TinypoolWorker[];
    readonly createProcessUsageTracker?: (options: ProcessUsageTrackerOptions) => RunProcessUsageTracker;
    readonly destroy: () => Promise<void>;
    readonly options: TinypoolFilledOptions;
    run: (task: unknown, options: TinypoolRunOptions) => Promise<unknown>;
    readonly setHostOutputSink?: (sink: WorkerPoolHostOutputSink | null) => void;
    readonly takeHostRunnerErrors?: () => readonly RunnerError[];
};

type TinypoolConstructor = new (options: TinypoolOptions) => TinypoolInstance;

type TinypoolModule = {
    readonly Tinypool: TinypoolConstructor;
};

const require = createRequire(import.meta.url);

function isTinypoolModule(value: unknown): value is TinypoolModule {
    return typeof value === 'object' &&
        value !== null &&
        typeof Reflect.get(value, 'Tinypool') === 'function';
}

export function loadTinypoolConstructor(): TinypoolConstructor {
    const moduleValue: unknown = require('tinypool');

    if (!isTinypoolModule(moduleValue)) {
        throw new Error('Tinypool module did not expose the Tinypool constructor.');
    }

    return moduleValue.Tinypool;
}
