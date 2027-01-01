import type { BenchmarkDefinitionSummary, BenchmarkLifecyclePolicy } from '../engine/benchmark-result.ts';
import { resolveBudgets, type ResolvedBudgets } from './benchmark-budget-resolution.ts';
import { summarizeBenchmarkDefinition } from './benchmark-definition-summary.ts';
import type { AuthoredWorkload, BenchmarkSpecification, WorkloadSelection } from './benchmark-specification.ts';
import { resolveCalibrationRules, type CalibrationRules } from './calibration-rules.ts';
import type { BenchmarkMeasurement } from './measurement-definition.ts';
import { timelineMeasurement } from './timeline-measurement.ts';
import { workload } from './workload.ts';

export type ResolvedBenchmarkDefinition = {
    readonly lifecycle: BenchmarkLifecyclePolicy;
    readonly summary: BenchmarkDefinitionSummary;
    readonly measurement: BenchmarkMeasurement;
    readonly normalization: CalibrationRules;
    readonly budgets: ResolvedBudgets;
    readonly workloadVisibility: WorkloadSelection['kind'];
};

function resolveWorkloads(workloads: readonly AuthoredWorkload[]): readonly AuthoredWorkload[] {
    const uniqueNames = new Set(workloads.map(function name(work) {
        return work.name;
    }));
    if (uniqueNames.size === 0 || uniqueNames.size !== workloads.length) {
        throw new TypeError('Benchmark requires unique workloads.');
    }
    return workloads.map(function immutable(work) {
        const { name, parameters } = workload(work.name, work.parameters);
        return { name, parameters, budgets: work.budgets };
    });
}

function declaredMetrics(
    workloads: readonly AuthoredWorkload[],
    diagnosticMetrics: readonly string[]
): ReadonlySet<string> {
    const limitedMetrics = workloads.flatMap(function metricNames(work) {
        return Object.keys(work.budgets);
    });
    return new Set([ ...limitedMetrics, ...diagnosticMetrics ]);
}

export function resolveBenchmarkDefinition(specification: BenchmarkSpecification): ResolvedBenchmarkDefinition {
    const workloads = resolveWorkloads(specification.selection.workloads);
    const budgets = resolveBudgets(workloads, specification.diagnosticMetrics);
    const measurement = specification.timeline === null
        ? specification.measurement
        : timelineMeasurement(specification.measurement, specification.timeline);
    const normalization = resolveCalibrationRules({
        measurement,
        metrics: declaredMetrics(workloads, specification.diagnosticMetrics),
        limits: workloads.map(function authoredLimits(work) {
            return work.budgets;
        })
    });
    const summary = summarizeBenchmarkDefinition({
        ...specification,
        workloads,
        measurement,
        normalization,
        budgets
    });
    return {
        summary,
        measurement,
        budgets,
        lifecycle: summary.lifecycle,
        normalization,
        workloadVisibility: specification.selection.kind
    };
}
