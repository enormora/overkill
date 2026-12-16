import {
    benchmark,
    defineMacro,
    workload,
    type BenchmarkMeasureContext,
    type BenchmarkMetrics,
    type ProcessSample
} from '@overkill-dev/test/bench';
import type { TestCase } from '@overkill-dev/test';
import { withResource } from '@overkill-dev/test/resources';
import type { PerformanceCase } from '../../benchmarks/performance-cases.ts';
import { definePerformanceProject } from './performance-project.ts';
import {
    executionMeasurement,
    recursiveTypeMeasurement,
    terminalMeasurement,
    type ScenarioMeasurement
} from './performance-measurements.ts';
import { calibrateTimings, performanceBudgets, performanceOptions } from './performance-policy.ts';

type ProcessContext = BenchmarkMeasureContext<{ readonly id: string; }, ProcessSample>;

function measureWorkloads(
    cases: readonly PerformanceCase[],
    measurement: ScenarioMeasurement
): TestCase {
    const { strategy, metrics, diagnosticMetrics, measureCase } = measurement;
    const first = cases[0];
    if (first === undefined) {
        throw new Error('Expected a performance workload.');
    }
    const project = definePerformanceProject(cases);
    const measure = withResource<typeof project, ProcessContext, Promise<BenchmarkMetrics>>(
        project,
        async function measureProject(context) {
            return await measureCase(context, context.resources.performanceProject);
        }
    );
    return benchmark([ first.family, first.route, first.scenario ].join('-'), {
        kind: 'runtime',
        workloads: cases.map(function (spec) {
            return workload(spec.shape, {
                id: spec.id,
                files: spec.files,
                suitesPerFile: spec.suitesPerFile,
                casesPerSuite: spec.casesPerSuite
            });
        }),
        measurement: calibrateTimings(strategy, [ ...metrics, ...diagnosticMetrics ]),
        measure,
        diagnosticMetrics,
        budgets: Object.fromEntries(cases.map(function (spec) {
            return [ spec.shape, performanceBudgets(spec.id, metrics) ];
        }))
    }, performanceOptions);
}

export const benchmarkExecution = defineMacro(function (cases: readonly PerformanceCase[]) {
    const scenario = cases[0]?.workload;
    if (scenario === undefined) {
        throw new Error('Expected a performance case.');
    }
    if (scenario.startsWith('recursive-find')) {
        return measureWorkloads(cases, recursiveTypeMeasurement);
    }
    if (scenario.endsWith('-pty')) {
        return measureWorkloads(cases, terminalMeasurement);
    }
    return measureWorkloads(cases, executionMeasurement(scenario));
});
