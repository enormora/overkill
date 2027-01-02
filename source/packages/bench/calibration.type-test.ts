import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import { defineResource } from '../resources/resources.entry-point.ts';
import { defineCalibrationResource, type CalibrationResource, type MetricBudget } from './bench.entry-point.ts';

type Reference = { readonly relativeTo: CalibrationResource; };
type IsMetricBudget<Limit> = Limit extends MetricBudget ? true : false;

export const testNode = suite('ratio limit and calibration types', [
    test('requires a limit to be either in the unit of its metric or relative to a reference', function (scope) {
        scope.assert(types.equal<IsMetricBudget<{ readonly maximum: 1; }>, true>());
        scope.assert(types.equal<IsMetricBudget<Reference & { readonly maximumRatio: 1; }>, true>());
        scope.assert(types.equal<IsMetricBudget<{ readonly maximumRatio: 1; }>, false>());
        scope.assert(types.equal<IsMetricBudget<Reference>, false>());
        scope.assert(types.equal<IsMetricBudget<Reference & { readonly maximum: 1; }>, false>());
        scope.assert(
            types.equal<IsMetricBudget<Reference & { readonly maximum: 1; readonly minimumRatio: 1; }>, false>()
        );
        return scope.assert.collect();
    }),
    test('infers ordinary calibration dependencies', function (scope) {
        const value = defineResource({
            name: 'value',
            scope: 'shared-per-worker',
            dependencies: {},
            requirements: [],
            dispose: null,
            acquire() {
                return 1;
            }
        });
        defineCalibrationResource({
            workload: { name: 'reference', parameters: {} },
            version: '1',
            unit: 'microseconds',
            dependencies: { value },
            run(context) {
                scope.assert(types.equal<typeof context.dependencies.value, number>());
                scope.assert(types.lacksKey<typeof context, 'assert'>());
                return context
                    .measure(function readReference() {
                        return context.dependencies.value;
                    })
                    .metrics
                    .durationMicroseconds;
            }
        });
        return scope.assert.collect();
    })
]);
