import type { WorkloadParameters } from '../test-backbone/workload-parameters.ts';
import type { BenchmarkBudgetDefinition } from '../engine/benchmark-result.ts';
import type { BenchmarkDefinition } from './benchmark-definition.ts';
import { normalizeMetricBudget, type MetricBudget } from './benchmark-budget-definition.ts';

type BudgetedDefinition = Pick<BenchmarkDefinition<WorkloadParameters>, 'budgets' | 'diagnosticMetrics'>;
export type ResolvedBudgets = ReadonlyMap<string, readonly BenchmarkBudgetDefinition[]>;

function isBudgetList(budget: MetricBudget | readonly MetricBudget[]): budget is readonly MetricBudget[] {
    return Array.isArray(budget);
}

function metricBudgets(definitions: BudgetedDefinition['budgets'][string]): readonly BenchmarkBudgetDefinition[] {
    return Object.entries(definitions).flatMap(function budgetsForMetric([ metric, budgets ]) {
        const entries = isBudgetList(budgets) ? budgets : [ budgets ];
        if (entries.length === 0) {
            throw new TypeError(`Metric ${metric} requires a budget.`);
        }
        return entries.map(function normalize(budget) {
            return normalizeMetricBudget(metric, budget);
        });
    });
}

export function resolveBudgets(definition: BudgetedDefinition, names: readonly string[]): ResolvedBudgets {
    if (
        Object.keys(definition.budgets).some(function unknownWorkload(name) {
            return !names.includes(name);
        })
    ) {
        throw new TypeError('Budget references an unknown workload.');
    }

    return new Map(names.map(function validateWorkload(name) {
        const budgets = definition.budgets[name];
        if (budgets === undefined || Object.keys(budgets).length === 0) {
            throw new TypeError(`Workload ${name} requires at least one budget.`);
        }
        const normalized = metricBudgets(budgets);
        if (
            normalized.some(function diagnosticBudget(budget) {
                return definition.diagnosticMetrics.includes(budget.metric);
            })
        ) {
            throw new TypeError('A budgeted metric cannot also be diagnostic.');
        }

        return [ name, Object.freeze(normalized) ];
    }));
}
