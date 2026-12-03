import { createBenchmarkLifecycle } from './benchmark-lifecycle.ts';
import { measureBenchmarkInvocation } from './benchmark-sample-lifetime.ts';
import type { SamplingSessionInput } from './benchmark-sampling-types.ts';
import type { ProcessSamplingSession } from './process-sampling.ts';

type ProfileInvocations = {
    readonly warmup: () => Promise<void>;
    readonly measure: () => Promise<void>;
    readonly settle: () => Promise<void>;
};
export function createProfileInvocations(
    input: SamplingSessionInput,
    processes: ProcessSamplingSession | null
): ProfileInvocations {
    const lifecycle = createBenchmarkLifecycle(input);
    lifecycle.validate();
    return {
        async warmup() {
            while (lifecycle.warmupSamples() < input.lifecycle.warmupSamples) {
                await measureBenchmarkInvocation(input, lifecycle.observeWarmup, lifecycle, {
                    processes,
                    phase: 'warmup'
                });
                await lifecycle.settle();
            }
        },
        async measure() {
            await measureBenchmarkInvocation(
                input,
                function () {
                    return undefined;
                },
                lifecycle,
                { processes, phase: 'measured' }
            );
        },
        settle: lifecycle.settle
    };
}
