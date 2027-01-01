import type { WorkloadParameters } from '../test-backbone/workload-parameters.ts';
import type { BenchmarkDefinitionSummary, BenchmarkLifecyclePolicy } from '../engine/benchmark-result.ts';
import type { ResolvedBudgets } from './benchmark-budget-resolution.ts';
import type { BenchmarkDefinition, BenchmarkOptions } from './benchmark-definition.ts';
import { resolveBenchmarkLifecyclePolicy } from './benchmark-lifecycle-policy.ts';
import type { CalibrationRules } from './calibration-rules.ts';
import { summarizeMeasurement, type BenchmarkMeasurement } from './measurement-definition.ts';
import { validateSamplingPolicy } from './sampling-policy.ts';
import { measurementTimelinePolicy } from './timeline-measurement.ts';

type ResolvedDefinitionParts =
    Pick<BenchmarkDefinition<WorkloadParameters>, 'diagnosticMetrics' | 'kind' | 'workloads'> &
    {
        readonly measurement: BenchmarkMeasurement;
        readonly normalization: CalibrationRules;
        readonly budgets: ResolvedBudgets;
    };

function summarizeNormalization(
    normalization: CalibrationRules
): BenchmarkDefinitionSummary['normalization'] {
    const normalizationSummary = Object.entries(normalization).map(function summarizeRule([ name, rule ]) {
        return [ name, {
            calibration: rule.calibration.calibration,
            scaling: rule.scaling,
            garbageCollection: rule.calibration.garbageCollection
        } ] as const;
    });
    return Object.freeze(Object.fromEntries(normalizationSummary));
}

export function summarizeBenchmarkDefinition(
    definition: ResolvedDefinitionParts,
    options: BenchmarkOptions
): BenchmarkDefinitionSummary & { readonly lifecycle: BenchmarkLifecyclePolicy; } {
    return Object.freeze({
        timeline: measurementTimelinePolicy(definition.measurement),
        normalization: summarizeNormalization(definition.normalization),
        lifecycle: resolveBenchmarkLifecyclePolicy(options.lifecycle),
        kind: definition.kind,
        workloads: Object.freeze(definition.workloads.map(function workloadSummary(work) {
            return Object.freeze({ name: work.name, parameters: work.parameters });
        })),
        measurement: summarizeMeasurement(definition.measurement),
        diagnostics: Object.freeze(Array.from(definition.diagnosticMetrics)),
        budgets: Object.freeze(Object.fromEntries(definition.budgets)),
        policy: validateSamplingPolicy(options.sampling)
    });
}
