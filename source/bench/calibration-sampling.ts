import { setImmediate as yieldToNextTurn } from 'node:timers/promises';
import type {
    CalibrationIdentity,
    CalibrationResult,
    BenchmarkNormalizationContext
} from '../engine/benchmark-result.ts';
import { createBenchmarkLifecycle, type BenchmarkLifecycle } from './benchmark-lifecycle.ts';
import { measureBenchmarkInvocation } from './benchmark-sample-lifetime.ts';
import type { AsyncMeasurementStrategy, MeasurementStrategy } from './measurement-types.ts';
import { createCalibrationObservations, type CalibrationObservations } from './calibration-observations.ts';
import type { SamplingSessionInput } from './benchmark-sampling-types.ts';

const maximumSamplesPerTurn = 32;
async function yieldCalibrationTurn(index: number, signal: AbortSignal): Promise<void> {
    if ((index + 1) % maximumSamplesPerTurn === 0) {
        await yieldToNextTurn(undefined, { signal });
    }
}
export type CalibrationSamplingInput =
    Pick<
        SamplingSessionInput,
        'body' | 'budgets' | 'context' | 'diagnostics' | 'lifecycle' | 'policy' | 'scope'
    > &
    { readonly measurement: AsyncMeasurementStrategy | MeasurementStrategy; };
function calibrationMachine(input: CalibrationSamplingInput): BenchmarkNormalizationContext['machine'] {
    const machine = input.scope.benchmarkEnvironment?.normalization?.machine;
    if (machine === undefined) {
        throw new TypeError('Calibration requires a benchmark runner reference context.');
    }
    return machine;
}
async function warmReference(
    input: CalibrationSamplingInput,
    lifecycle: BenchmarkLifecycle
): Promise<void> {
    for (let index = 0; index < input.lifecycle.warmupSamples; index += 1) {
        await measureBenchmarkInvocation(input, lifecycle.observeWarmup, lifecycle, {
            processes: null,
            phase: 'warmup'
        });
        await lifecycle.settle();
        await yieldCalibrationTurn(index, input.scope.signal);
    }
}
async function measuredReference(
    input: CalibrationSamplingInput,
    lifecycle: BenchmarkLifecycle,
    observations: CalibrationObservations
): Promise<CalibrationResult> {
    for (let index = 0; index < input.policy.maximumSamples; index += 1) {
        await measureBenchmarkInvocation(input, observations.observe, lifecycle, {
            processes: null,
            phase: 'measured'
        });
        await lifecycle.settle();
        await yieldCalibrationTurn(index, input.scope.signal);
        if (observations.checkpoint()) {
            return observations.result();
        }
    }
    return observations.result();
}
async function runCalibration(
    input: CalibrationSamplingInput,
    observations: CalibrationObservations
): Promise<CalibrationResult> {
    const lifecycle = createBenchmarkLifecycle(input);
    lifecycle.validate();
    await warmReference(input, lifecycle);
    return await measuredReference(input, lifecycle, observations);
}
export async function sampleCalibration(
    identity: CalibrationIdentity,
    input: CalibrationSamplingInput
): Promise<CalibrationResult> {
    let observations: CalibrationObservations | null = null;
    try {
        const machine = calibrationMachine(input);
        observations = createCalibrationObservations({
            identity,
            ...machine,
            execution: { nodeVersion: process.versions.node, nodeArguments: Array.from(process.execArgv) },
            sampling: input.policy,
            lifecycle: input.lifecycle
        });
        return await runCalibration(input, observations);
    } catch (error: unknown) {
        return {
            kind: 'non-comparable',
            reason: error instanceof Error ? error.message : String(error),
            samples: observations?.samples() ?? []
        };
    }
}

type CalibrationSampler = {
    readonly identity: CalibrationIdentity;
    readonly sample: (input: CalibrationSamplingInput) => Promise<CalibrationResult>;
};
type CachedCalibration = {
    readonly execution: BenchmarkNormalizationContext | string;
    readonly result: Promise<CalibrationResult>;
};
function calibrationExecution(input: CalibrationSamplingInput): BenchmarkNormalizationContext | string | null {
    const context = input.scope.benchmarkEnvironment?.normalization ?? null;
    return context === null ? null : context.executionId ?? context;
}
export function createCalibrationSampler(identity: CalibrationIdentity): CalibrationSampler {
    let latest: CachedCalibration | null = null;
    return {
        identity,
        async sample(input) {
            const execution = calibrationExecution(input);
            if (execution !== null && latest?.execution === execution) {
                return latest.result;
            }
            const result = sampleCalibration(identity, input);
            latest = execution === null ? null : { execution, result };
            return result;
        }
    };
}
