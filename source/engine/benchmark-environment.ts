import { randomUUID } from 'node:crypto';
import { readBenchmarkMachine } from '../bench/calibration-machine.ts';
import { withRunnerInfrastructure } from '../execution-ownership.ts';
import type { BenchmarkProfilePass } from './benchmark-profiling.ts';
import type { BenchmarkGarbageCollectionPolicy, BenchmarkNormalizationContext } from './benchmark-result.ts';
import type { BenchmarkGarbageCollectionCapability } from './benchmark-garbage-collection.ts';

export type BenchmarkExecutionEnvironment = {
    readonly profiling?: BenchmarkProfilePass;
    readonly profileGarbageCollection: BenchmarkGarbageCollectionPolicy;
    readonly garbageCollection: BenchmarkGarbageCollectionCapability;
    readonly normalization: BenchmarkNormalizationContext | null;
};

export function directBenchmarkExecutionEnvironment(
    environment: BenchmarkExecutionEnvironment | null
): BenchmarkExecutionEnvironment {
    if (environment !== null && environment.normalization !== null) {
        return environment;
    }

    return {
        profileGarbageCollection: 'off',
        garbageCollection: {
            kind: 'unavailable',
            reason: 'Direct execution does not enable forced garbage collection.'
        },
        ...environment,
        normalization: {
            executionId: withRunnerInfrastructure(randomUUID),
            mode: 'compare',
            comparesBaselines: false,
            profile: 'direct',
            machine: readBenchmarkMachine(),
            references: [],
            saved: []
        }
    };
}
