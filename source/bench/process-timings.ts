import type { MetricReading } from '../engine/benchmark-metrics.ts';
import type { MetricReadings } from './measurement-types.ts';
import { microsecondsPerSecond, nanosecondsPerMicrosecond } from './measurement-units.ts';
import { availableMetric, unavailableMetric } from './metric-reading.ts';
import type { ProcessCompletionResult } from './process-interactions.ts';
import type { MeasuredProcess } from './process-observation.ts';
import type { ProcessOutput } from './process-output.ts';

export type ProcessTimingInput = {
    readonly completed: ProcessCompletionResult;
    readonly output: ProcessOutput;
    readonly started: bigint;
};
const nanosecondsPerMillisecond = 1_000_000;

function outputLatency(started: bigint, observed: bigint | null): MetricReading {
    const provenance = { collector: 'process-wall-clock-v1', scope: 'process' as const, unit: 'milliseconds' };
    return observed === null
        ? unavailableMetric('The corresponding output marker was not observed or configured.', provenance)
        : availableMetric(Number(observed - started) / nanosecondsPerMillisecond, provenance);
}

function measuredOutputBytes(output: ProcessOutput): MetricReading {
    const snapshot = output.snapshot();
    const bytes = snapshot.kind === 'pipes' ? snapshot.stdout.bytes + snapshot.stderr.bytes : snapshot.terminal.bytes;
    return availableMetric(bytes, { collector: 'process-output-v1', scope: 'process', unit: 'bytes' });
}

type TimingMetric = 'durationMicroseconds' | 'firstOutputMilliseconds' | 'operationsPerSecond';
type ProcessWallReadings = Pick<MeasuredProcess['metrics'], TimingMetric | 'outputBytes' | 'startupMilliseconds'>;
type ProcessTimingReadings = MetricReadings & ProcessWallReadings;

export function processTimings(input: ProcessTimingInput): ProcessTimingReadings {
    const duration = Number(input.completed.time - input.started) / nanosecondsPerMicrosecond;
    const provenance = { collector: 'process-wall-clock-v1', scope: 'process' as const, unit: 'microseconds' };
    const throughput = { ...provenance, unit: 'operations/second' };
    return {
        durationMicroseconds: availableMetric(duration, provenance),
        operationsPerSecond: duration === 0
            ? unavailableMetric('Measured duration is zero.', throughput)
            : availableMetric(microsecondsPerSecond / duration, throughput),
        firstOutputMilliseconds: outputLatency(input.started, input.output.firstOutput()),
        startupMilliseconds: outputLatency(input.started, input.completed.readiness),
        outputBytes: measuredOutputBytes(input.output),
        ...input.completed.interactions
    };
}
