import type { ProcessCommand } from './process-command.ts';
import { unavailableCommandUsage, type CommandUsageReadings } from './command-usage.ts';
import type { MeasuredProcess, ProcessObservation } from './process-observation.ts';
import { processTimings, type ProcessTimingInput } from './process-timings.ts';
import { unavailableChildMetrics } from './node-child-metrics.ts';
import type { NodeProbeReport } from './process-node-readings.ts';

type ProcessMeasurementInput = ProcessTimingInput & {
    readonly request: ProcessCommand;
    readonly instrumentation: 'node' | 'off';
    readonly report: NodeProbeReport | null;
};

function observedCompletion(input: ProcessMeasurementInput): ProcessObservation['completion'] {
    if (input.request.completion.kind !== 'exit') {
        return { kind: input.request.completion.kind };
    }
    if (input.completed.exit?.code === null || input.completed.exit === null) {
        throw new Error('Exit completion requires an observed exit code.');
    }
    return { kind: 'exit', code: input.completed.exit.code };
}

function childMetrics(input: ProcessMeasurementInput): NodeProbeReport['metrics'] {
    return input.report?.metrics ?? unavailableChildMetrics('Node child instrumentation is off.');
}

function processMetadata(input: ProcessMeasurementInput): ProcessObservation['metadata'] {
    const terminal = input.request.kind === 'pty'
        ? { name: input.request.name, columns: input.request.columns, rows: input.request.rows }
        : null;
    return {
        version: 1,
        instrumentation: input.instrumentation,
        runtime: input.report?.runtime ?? null,
        observationMicroseconds: input.report?.observationMicroseconds ?? null,
        backend: input.request.kind,
        terminal
    };
}

function operatingSystemUsage(input: ProcessMeasurementInput): CommandUsageReadings {
    return input.completed.exit === null
        ? unavailableCommandUsage('The command was still running when the measurement ended.')
        : input.completed.exit.usage;
}

export function processMeasurementResult(input: ProcessMeasurementInput): MeasuredProcess {
    return {
        value: {
            completion: observedCompletion(input),
            output: input.output.snapshot(),
            metadata: processMetadata(input)
        },
        metrics: {
            ...processTimings(input),
            ...operatingSystemUsage(input),
            ...childMetrics(input)
        }
    };
}
