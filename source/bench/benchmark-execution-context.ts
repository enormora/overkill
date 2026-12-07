import { directBenchmarkExecutionEnvironment } from '../engine/benchmark-environment.ts';
import type { BenchmarkLifecyclePolicy, ResolvedBenchmarkLifecyclePolicy } from '../engine/benchmark-result.ts';
import { resolveBenchmarkGarbageCollection } from '../engine/benchmark-garbage-collection.ts';
import type { BenchmarkScope } from '../engine/benchmark-node.ts';

export function directBenchmarkEnvironment(scope: BenchmarkScope): BenchmarkScope {
    if (scope.benchmarkEnvironment !== null && scope.benchmarkEnvironment.normalization !== null) {
        return scope;
    }
    return {
        ...scope,
        benchmarkEnvironment: directBenchmarkExecutionEnvironment(scope.benchmarkEnvironment)
    };
}

export function benchmarkLifecyclePolicy(
    policy: BenchmarkLifecyclePolicy,
    scope: BenchmarkScope
): ResolvedBenchmarkLifecyclePolicy {
    return {
        ...policy,
        garbageCollection: resolveBenchmarkGarbageCollection(
            policy.garbageCollection,
            scope.benchmarkEnvironment?.profileGarbageCollection ?? 'off'
        )
    };
}
