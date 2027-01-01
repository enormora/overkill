import { suite, test } from '@overkill-dev/test';

import { observationVariance } from './statistical-primitives.ts';
import { normalizeMetricBudget } from './benchmark-budget-definition.ts';
import { createMetricObservations, normalizeBenchmarkMetrics, observationSummary } from './benchmark-observations.ts';
import { availableMetric, unavailableMetric } from './metric-reading.ts';
import { measurementStrategy } from './measurement-strategy.ts';
import type { MetricCollector } from './measurement-types.ts';

const schemaError = { name: 'ZodError' };
const provenance = { collector: 'custom', scope: 'custom' as const, unit: 'bytes' };

export const testNode = suite('measurement contracts', [
    test('rejects variance overflow instead of returning a non-finite interval', function (scope) {
        scope.assert.throws(function () {
            return observationVariance([ Number.MAX_VALUE, -Number.MAX_VALUE ]);
        }, { message: 'Statistic sampleVariance did not produce a finite value.' });
        return scope.assert.collect();
    }),
    test('rejects empty, reversed, unknown, and invalid statistical bounds', function (scope) {
        for (
            const [ budget, matcher ] of [
                [ {}, schemaError ],
                [ { maximum: 2, unrelated: true }, { message: 'Unknown budget field unrelated for value.' } ],
                [ { minimum: 3, maximum: 2 }, schemaError ],
                [ { maximum: Number.POSITIVE_INFINITY }, schemaError ],
                [ { maximum: 2, statistic: { kind: 'quantile', probability: 0 } }, schemaError ],
                [ { maximum: 2, statistic: { kind: 'quantile', probability: 1 } }, schemaError ],
                [ { maximum: 2, statistic: { kind: 'mean', range: { minimum: 3, maximum: 2 } } }, schemaError ],
                [
                    { maximum: 2, statistic: { kind: 'mean', range: { minimum: -1e308, maximum: 1e308 } } },
                    schemaError
                ]
            ] as const
        ) {
            scope.assert.throws(function () {
                Reflect.apply(normalizeMetricBudget, undefined, [ 'value', budget ]);
            }, matcher);
        }
        const mean = normalizeMetricBudget('value', {
            minimum: 0,
            maximum: 2,
            statistic: { kind: 'mean', range: { minimum: 0, maximum: 2 } }
        });
        scope.assert.true(Object.isFrozen(mean.statistic));
        scope.assert.true(mean.statistic.kind === 'mean' && Object.isFrozen(mean.statistic.range));
        return scope.assert.collect();
    }),
    test('rejects collector identity collisions and invalid metric declarations', function (scope) {
        const collector: MetricCollector = {
            version: '1',
            name: 'custom',
            mode: 'sync',
            metrics: [],
            prepare() {
                throw new Error('Validation must not prepare collectors.');
            }
        };
        for (
            const collectors of [
                [ { ...collector, name: '' } ],
                [ { ...collector, version: '' } ],
                [ collector, collector ],
                [ { ...collector, metrics: [ { ...provenance, name: '' } ] } ],
                [ { ...collector, metrics: [ { ...provenance, name: 'value', unit: '' } ] } ],
                [ { ...collector, metrics: [ { ...provenance, name: 'durationMicroseconds' } ] } ],
                [ { ...collector, metrics: [ { ...provenance, name: 'value' }, { ...provenance, name: 'value' } ] } ]
            ]
        ) {
            scope.assert.throws(function () {
                return measurementStrategy(collectors);
            }, { type: TypeError });
        }
        return scope.assert.collect();
    }),
    test('retains unavailable evidence and rejects provenance changes', function (scope) {
        const observations = createMetricObservations();
        scope.assert.throws(function () {
            return observationSummary(observations);
        }, { type: TypeError });
        observations.append(unavailableMetric('unsupported', provenance));
        observations.append(unavailableMetric('unsupported', provenance));
        scope.assert.deepEqual(observationSummary(observations), {
            count: 0,
            minimum: null,
            maximum: null,
            mean: null,
            median: null,
            provenance,
            unavailableReasons: [ 'unsupported' ]
        });
        return scope.assert.collect();
    }),
    test('summarizes zero readings and rejects provenance changes before appending', function (scope) {
        const observations = createMetricObservations();
        observations.append(availableMetric(0, provenance));
        observations.append(availableMetric(0, provenance));
        const summary = observationSummary(observations);
        scope.assert.equal(summary.mean, 0);
        scope.assert.equal(summary.median, 0);
        scope.assert.equal(summary.count, 2);
        scope.assert.throws(function () {
            observations.append(availableMetric(1, { ...provenance, unit: 'count' }));
        }, { message: 'Metric changed unit or provenance between samples.' });
        scope.assert.equal(observations.readings().length, 2);
        return scope.assert.collect();
    }),
    test('normalizes finite custom values and validates explicit readings', function (scope) {
        scope.assert.deepEqual(normalizeBenchmarkMetrics({ value: 3 }), {
            value: {
                availability: 'available',
                value: 3,
                provenance: { collector: 'measure-return', scope: 'custom', unit: 'number' }
            }
        });
        const reading = unavailableMetric('not supported', provenance);
        scope.assert.deepEqual(normalizeBenchmarkMetrics({ value: reading }), { value: reading });
        for (const metrics of [ { value: Number.NaN }, { value: Number.POSITIVE_INFINITY }, { '': 3 } ]) {
            scope.assert.throws(function () {
                return normalizeBenchmarkMetrics(metrics);
            }, schemaError);
        }
        scope.assert.throws(function () {
            return availableMetric(Number.NaN, provenance);
        }, { type: TypeError });
        return scope.assert.collect();
    })
]);
