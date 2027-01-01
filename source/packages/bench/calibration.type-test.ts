import type { IsEqual } from 'type-fest';
import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import { defineResource } from '../resources/resources.entry-point.ts';
import {
    wallClockMeasurement,
    asyncMeasurementStrategy,
    cpuCalibration,
    benchmark,
    workload,
    type BenchmarkSample,
    type CalibrationResource,
    type MetricBudget,
    type MeasurementSample,
    type AsyncMeasurementSample,
    processMeasurement,
    type ProcessSample,
    defineCalibrationResource
} from './bench.entry-point.ts';

type Reference = { readonly relativeTo: CalibrationResource; };
type IsMetricBudget<Limit> = Limit extends MetricBudget ? true : false;

export const testNode = suite('sample inference with ratio limits', [
    test('preserves synchronous sample inference', function (scope) {
        benchmark('calibrated', {
            kind: 'runtime',
            workloads: [ workload('one', {}) ],
            measurement: wallClockMeasurement(),
            measure({ sample }) {
                scope.assert(
                    types.equal<IsEqual<typeof sample, BenchmarkSample<MeasurementSample>>, true>()
                );
                return sample
                    .measure(function readReference() {
                        return 1;
                    })
                    .metrics;
            },
            diagnosticMetrics: [],
            budgets: { one: { durationMicroseconds: { maximumRatio: 100, relativeTo: cpuCalibration() } } }
        });
        return scope.assert.collect();
    }),
    test('preserves asynchronous and process sample inference', function (scope) {
        benchmark('async', {
            kind: 'runtime',
            workloads: [ workload('one', {}) ],
            measurement: asyncMeasurementStrategy([]),
            measure({ sample }) {
                scope.assert(
                    types.equal<IsEqual<typeof sample, BenchmarkSample<AsyncMeasurementSample>>, true>()
                );
                return { value: 1 };
            },
            diagnosticMetrics: [],
            budgets: { one: { value: { maximumRatio: 100, relativeTo: cpuCalibration() } } }
        });
        benchmark('process', {
            kind: 'startup',
            workloads: [ workload('one', {}) ],
            measurement: processMeasurement({ instrumentation: 'off' }),
            measure({ sample }) {
                scope.assert(types.equal<IsEqual<typeof sample, BenchmarkSample<ProcessSample>>, true>());
                return { durationMicroseconds: 1 };
            },
            diagnosticMetrics: [],
            budgets: { one: { durationMicroseconds: { maximumRatio: 100, relativeTo: cpuCalibration() } } }
        });
        return scope.assert.collect();
    }),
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
            workload: workload('reference', {}),
            version: '1',
            unit: 'microseconds',
            dependencies: { value },
            measurement: wallClockMeasurement(),
            measure({ dependencies, sample }) {
                scope.assert(types.equal<typeof dependencies.value, number>());
                scope.assert(
                    types.equal<IsEqual<typeof sample, BenchmarkSample<MeasurementSample>>, true>()
                );
                return sample
                    .measure(function readReference() {
                        return dependencies.value;
                    })
                    .metrics
                    .durationMicroseconds;
            }
        });
        return scope.assert.collect();
    })
]);
