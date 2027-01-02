import type { MetricReading } from '../engine/benchmark-metrics.ts';
import {
    processRequestForCommand,
    type CommandRequest,
    type PipeCommandRequest,
    type TerminalCommandRequest
} from './command-request.ts';
import { markMeasuredReadings } from './measurement-attribution.ts';
import type { CommandUsageMetric } from './command-usage.ts';
import type { MetricReadings } from './measurement-types.ts';
import { nodeChildReadingsSchema, type NodeProbeReport } from './process-node-readings.ts';
import type { MeasuredProcess, ProcessObservation } from './process-observation.ts';
import type { ProcessInstrumentation } from './process-measurement.ts';
import type { ProcessSampleLifetime } from './process-invocation.ts';

type CommandOutput = ProcessObservation['output'];
type PipeOutput = Extract<CommandOutput, { readonly kind: 'pipes'; }>;
type TerminalOutput = Extract<CommandOutput, { readonly kind: 'terminal'; }>;
type LaunchMetric =
    CommandUsageMetric |
    'durationMicroseconds' |
    'firstOutputMilliseconds' |
    'operationsPerSecond' |
    'outputBytes' |
    'startupMilliseconds' |
    `interaction.${string}.durationMicroseconds`;
type CommandMetrics = {
    readonly node: LaunchMetric | keyof NodeProbeReport['metrics'];
    readonly off: LaunchMetric;
};
export type MeasuredCommand<
    Output extends CommandOutput = CommandOutput,
    Instrumentation extends ProcessInstrumentation = ProcessInstrumentation
> = {
    readonly completion: ProcessObservation['completion'];
    readonly output: Output;
    readonly metadata: ProcessObservation['metadata'];
    readonly metrics: Readonly<Record<CommandMetrics[Instrumentation], MetricReading>>;
};
export type CommandMeasure<Instrumentation extends ProcessInstrumentation = ProcessInstrumentation> = {
    (request: PipeCommandRequest): Promise<MeasuredCommand<PipeOutput, Instrumentation>>;
    (request: TerminalCommandRequest): Promise<MeasuredCommand<TerminalOutput, Instrumentation>>;
};
export type CommandSampleLifetime = {
    readonly sample: { readonly measure: (request: CommandRequest) => Promise<unknown>; };
    readonly ensureMeasured: () => void;
    readonly dispose: () => Promise<void>;
};

const childMetricNames = new Set(Object.keys(nodeChildReadingsSchema.shape));

function observedMetrics(measured: MeasuredProcess): MetricReadings {
    return measured.value.metadata.instrumentation === 'node'
        ? measured.metrics
        : Object.fromEntries(
            Object.entries(measured.metrics).filter(function isLaunchMetric([ name ]) {
                return !childMetricNames.has(name);
            })
        );
}

export function createCommandSample(launch: ProcessSampleLifetime): CommandSampleLifetime {
    return {
        sample: {
            async measure(request) {
                const measured = await launch.sample.process(processRequestForCommand(request));
                return { ...measured.value, metrics: markMeasuredReadings(observedMetrics(measured)) };
            }
        },
        ensureMeasured: launch.ensureMeasured,
        dispose: launch.dispose
    };
}
