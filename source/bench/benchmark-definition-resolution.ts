import type { WorkloadParameters } from '../test-backbone/workload-parameters.ts';
import type { BenchmarkDefinitionSummary, BenchmarkLifecyclePolicy } from '../engine/benchmark-result.ts';
import type { BenchmarkMeasurement } from './measurement-definition.ts';
import { resolveMeasurement } from './measurement-resolution.ts';
import { resolveCalibrationRules, type CalibrationRules } from './calibration-rules.ts';
import type { BenchmarkDefinition, BenchmarkOptions } from './benchmark-definition.ts';
import { resolveBudgets, type ResolvedBudgets } from './benchmark-budget-resolution.ts';
import { summarizeBenchmarkDefinition } from './benchmark-definition-summary.ts';
import { workload } from './workload.ts';

type BenchmarkCore = Pick<
    BenchmarkDefinition<WorkloadParameters>,
    'budgets' | 'diagnosticMetrics' | 'kind' | 'workloads'
>;
type MeasurementDefinition = { readonly measurement: BenchmarkMeasurement; };
type BenchmarkDefinitionData = BenchmarkCore & MeasurementDefinition;
export type ResolvedBenchmarkDefinition = {
    readonly lifecycle: BenchmarkLifecyclePolicy;
    readonly summary: BenchmarkDefinitionSummary;
    readonly measurement: BenchmarkMeasurement;
    readonly normalization: CalibrationRules;
    readonly budgets: ResolvedBudgets;
};

function resolveWorkloads(definition: BenchmarkDefinitionData): BenchmarkDefinitionData['workloads'] {
    const uniqueNames = new Set(definition.workloads.map(function name(work) {
        return work.name;
    }));
    if (uniqueNames.size === 0 || uniqueNames.size !== definition.workloads.length) {
        throw new TypeError('Benchmark requires unique workloads.');
    }
    return definition.workloads.map(function immutable(work) {
        return workload(work.name, work.parameters);
    });
}

export function resolveBenchmarkDefinition(
    definition: BenchmarkDefinitionData,
    options: BenchmarkOptions
): ResolvedBenchmarkDefinition {
    const workloads = resolveWorkloads(definition);
    const budgets = resolveBudgets(
        definition,
        workloads.map(function name(work) {
            return work.name;
        })
    );
    const measurement = resolveMeasurement(definition.measurement);
    const limits = Object.values(definition.budgets);
    const normalization = resolveCalibrationRules({
        measurement,
        metrics: new Set([ ...definition.diagnosticMetrics, ...limits.flatMap(Object.keys) ]),
        limits
    });
    const summary = summarizeBenchmarkDefinition(
        { ...definition, workloads, measurement, normalization, budgets },
        options
    );
    return { summary, measurement, budgets, lifecycle: summary.lifecycle, normalization };
}
