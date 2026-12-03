import type { BenchmarkProfilePass } from './benchmark-profiling.ts';
import type { BenchmarkGarbageCollectionPolicy, BenchmarkNormalizationContext } from './benchmark-result.ts';
import type { BenchmarkGarbageCollectionCapability } from './benchmark-garbage-collection.ts';

export type BenchmarkExecutionEnvironment = {
    readonly profiling?: BenchmarkProfilePass;
    readonly profileGarbageCollection: BenchmarkGarbageCollectionPolicy;
    readonly garbageCollection: BenchmarkGarbageCollectionCapability;
    readonly normalization: BenchmarkNormalizationContext | null;
};
