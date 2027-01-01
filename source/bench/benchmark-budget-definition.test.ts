import { suite, table, test } from '@overkill-dev/test';

import { cpuCalibration } from './cpu-calibration.ts';
import { normalizeMetricBudget } from './benchmark-budget-definition.ts';

const calibration = cpuCalibration();
const median = { kind: 'quantile', probability: 0.5 } as const;
const invalidBudgets = [
    {
        name: 'a ratio without its reference',
        budget: { maximumRatio: 2 },
        message: 'Limits for value with maximumRatio or minimumRatio require relativeTo.'
    },
    {
        name: 'a reference without a ratio',
        budget: { maximum: 2, relativeTo: calibration },
        message: 'Limits for value with relativeTo require maximumRatio or minimumRatio instead of maximum or minimum.'
    },
    {
        name: 'a ratio next to a limit in the unit of the metric',
        budget: { minimum: 1, maximumRatio: 2, relativeTo: calibration },
        message: 'Limits for value with relativeTo require maximumRatio or minimumRatio instead of maximum or minimum.'
    },
    {
        name: 'a reference that is no calibration resource',
        budget: { maximumRatio: 2, relativeTo: 'integer-mix' },
        message: 'Limits for value require a calibration resource in relativeTo.'
    },
    {
        name: 'an unknown field',
        budget: { maximun: 2 },
        message: 'Unknown budget field maximun for value.'
    }
];

export const testNode = suite('benchmark limits', [
    test('keeps limits in the unit of the metric', function (scope) {
        scope.assert.deepEqual(normalizeMetricBudget('value', { maximum: 90 }), {
            metric: 'value',
            statistic: median,
            minimum: null,
            maximum: 90,
            relativeTo: null
        });
        return scope.assert.collect();
    }),
    test('keeps ratio limits together with the identity of their reference', function (scope) {
        scope.assert.deepEqual(
            normalizeMetricBudget('value', { minimumRatio: 0.5, maximumRatio: 2, relativeTo: calibration }),
            {
                metric: 'value',
                statistic: median,
                minimum: 0.5,
                maximum: 2,
                relativeTo: calibration.calibration
            }
        );
        return scope.assert.collect();
    }),
    table({
        title: 'rejects',
        cases: invalidBudgets,
        caseTitle(input) {
            return input.name;
        },
        test(scope) {
            const { budget, message } = scope.parameters;
            scope.assert.throws(function () {
                Reflect.apply(normalizeMetricBudget, undefined, [ 'value', budget ]);
            }, { message });
            return scope.assert.collect();
        }
    }),
    table({
        title: 'rejects the ratio',
        cases: [ 0, -1, Number.POSITIVE_INFINITY ],
        caseTitle: String,
        test(scope) {
            const maximumRatio = scope.parameters;
            scope.assert.throws(function () {
                normalizeMetricBudget('value', { maximumRatio, relativeTo: calibration });
            }, { message: 'Ratio limits for value require positive finite numbers.' });
            return scope.assert.collect();
        }
    })
]);
