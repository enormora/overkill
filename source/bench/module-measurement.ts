import type { MetricReading } from '../engine/benchmark-metrics.ts';
import type { ProcessObservation } from './process-observation.ts';

export type ModuleMeasurementStrategy = { readonly mode: 'module'; };
export type ModuleImportRequest = {
    readonly kind: 'import';
    readonly url: URL;
    readonly workingDirectory?: string | null;
    readonly environment?: Readonly<Record<string, string>> | null;
    readonly nodeArguments?: readonly string[];
};
type ModuleImportMetric =
    'durationMicroseconds' |
    'operationsPerSecond' |
    'outputBytes' |
    'processStartupMilliseconds';
export type MeasuredModuleImport = {
    readonly url: string;
    readonly nodeVersion: string;
    readonly nodeArguments: readonly string[];
    readonly output: Extract<ProcessObservation['output'], { readonly kind: 'pipes'; }>;
    readonly metrics: Readonly<Record<ModuleImportMetric, MetricReading>>;
};
export type ModuleMeasure = (request: ModuleImportRequest) => Promise<MeasuredModuleImport>;
export type ModuleImportObservation = {
    readonly url: string;
    readonly nodeVersion: string;
    readonly nodeArguments: readonly string[];
    readonly durationMicroseconds: number;
    readonly processStartupMilliseconds: number;
    readonly failure: string | null;
};

export function moduleMeasurement(): ModuleMeasurementStrategy {
    return Object.freeze({ mode: 'module' });
}
