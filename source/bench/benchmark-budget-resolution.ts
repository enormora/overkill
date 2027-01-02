import type { BenchmarkBudgetDefinition } from '../engine/benchmark-result.ts';
import { normalizeMetricBudget, type MetricBudget } from './benchmark-budget-definition.ts';

export type AuthoredBudgets = Readonly<Record<string, MetricBudget | readonly MetricBudget[] | undefined>>;
type BudgetedWorkload = { readonly name: string; readonly budgets: AuthoredBudgets; };
export type ResolvedBudgets = ReadonlyMap<string, readonly BenchmarkBudgetDefinition[]>;

export function metricLimits(limits: AuthoredBudgets[string]): readonly MetricBudget[] {
    return limits === undefined ? [] : [ limits ].flat();
}

function normalizedBudgets(budgets: AuthoredBudgets): readonly BenchmarkBudgetDefinition[] {
    return Object.entries(budgets).flatMap(function budgetsForMetric([ metric, authored ]) {
        const limits = metricLimits(authored);
        if (limits.length === 0) {
            throw new TypeError(`Metric ${metric} requires a budget.`);
        }
        return limits.map(function normalize(limit) {
            return normalizeMetricBudget(metric, limit);
        });
    });
}

export function resolveBudgets(
    workloads: readonly BudgetedWorkload[],
    diagnosticMetrics: readonly string[]
): ResolvedBudgets {
    return new Map(workloads.map(function resolveWorkloadBudgets(work) {
        const budgets = normalizedBudgets(work.budgets);
        if (budgets.length === 0) {
            throw new TypeError(`Workload ${work.name} requires at least one budget.`);
        }
        const diagnostic = budgets.find(function isDiagnostic(budget) {
            return diagnosticMetrics.includes(budget.metric);
        });
        if (diagnostic !== undefined) {
            throw new TypeError('A budgeted metric cannot also be diagnostic.');
        }
        return [ work.name, Object.freeze(budgets) ];
    }));
}
