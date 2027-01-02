import { suite, test } from '@overkill-dev/test';
import { resolveBenchmarkDefinition } from './benchmark-definition-resolution.ts';
import { defaultBenchmarkLifecyclePolicy } from './benchmark-lifecycle-policy.ts';
import type { BenchmarkSpecification, WorkloadSelection } from './benchmark-specification.ts';
import { wallClockMeasurement } from './measurement-strategy.ts';
import { defaultSamplingPolicy } from './sampling-policy.ts';

const budgeted = { name: 'one', parameters: {}, budgets: { value: { maximum: 2 } } };
function selectWorkloads(workloads: WorkloadSelection['workloads']): WorkloadSelection {
    return { kind: 'named', workloads };
}
const definition: BenchmarkSpecification = {
    kind: 'function',
    selection: selectWorkloads([ budgeted ]),
    measurement: wallClockMeasurement(),
    timeline: null,
    diagnosticMetrics: [],
    lifecycle: defaultBenchmarkLifecyclePolicy,
    sampling: defaultSamplingPolicy
};

export const testNode = suite('benchmark definition resolution', [
    test('rejects duplicate workloads and incomplete budgets', function (scope) {
        const invalid = [
            [ { ...definition, selection: selectWorkloads([]) }, 'Benchmark requires unique workloads.' ],
            [
                { ...definition, selection: selectWorkloads([ budgeted, budgeted ]) },
                'Benchmark requires unique workloads.'
            ],
            [
                { ...definition, selection: selectWorkloads([ { ...budgeted, budgets: {} } ]) },
                'Workload one requires at least one budget.'
            ],
            [
                { ...definition, selection: selectWorkloads([ { ...budgeted, budgets: { value: [] } } ]) },
                'Metric value requires a budget.'
            ],
            [ { ...definition, diagnosticMetrics: [ 'value' ] }, 'A budgeted metric cannot also be diagnostic.' ]
        ] as const;
        for (const [ candidate, message ] of invalid) {
            scope.assert.throws(function () {
                return resolveBenchmarkDefinition(candidate);
            }, { message });
        }
        return scope.assert.collect();
    }),
    test('normalizes multiple budgets and retains asynchronous strategies', function (scope) {
        const resolved = resolveBenchmarkDefinition({
            ...definition,
            measurement: { mode: 'async', collectors: [] },
            selection: selectWorkloads([ { ...budgeted, budgets: { value: [ { minimum: 1 }, { maximum: 2 } ] } } ])
        });
        scope.assert.equal(resolved.measurement.mode, 'async');
        scope.assert.deepEqual(
            (resolved.budgets.get('one') ?? []).map(function threshold(budget) {
                return [ budget.minimum, budget.maximum ];
            }),
            [ [ 1, null ], [ null, 2 ] ]
        );
        return scope.assert.collect();
    }),
    test('relates only limited and diagnostic metrics to a calibration', function (scope) {
        const resolved = resolveBenchmarkDefinition({
            ...definition,
            selection: selectWorkloads([ {
                ...budgeted,
                budgets: { value: { maximum: 2 }, durationMicroseconds: { maximum: 5 } }
            } ]),
            diagnosticMetrics: [ 'operationsPerSecond' ]
        });
        scope.assert.deepEqual(Object.keys(resolved.normalization), [ 'durationMicroseconds', 'operationsPerSecond' ]);
        return scope.assert.collect();
    }),
    test('needs no calibration for a benchmark that declares only its own metrics', function (scope) {
        scope.assert.deepEqual(resolveBenchmarkDefinition(definition).summary.normalization, {});
        return scope.assert.collect();
    })
]);
