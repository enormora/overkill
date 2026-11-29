import { suite, test } from '../test/test.entry-point.ts';
import type { IsEqual } from 'type-fest';
import { types } from '../type-test/type-test.entry-point.ts';
import type * as standard from '../test/bench.entry-point.ts';
import { defineResource } from '../resources/resources.entry-point.ts';
import * as bench from './bench.entry-point.ts';

export const testNode = suite('calibrated measurement inference', [
    test('preserves synchronous sample inference', function (scope) {
        const measurement = bench.calibratedMeasurement(bench.wallClockMeasurement(), {
            durationMicroseconds: { calibration: bench.cpuCalibration(), scaling: 'proportional' }
        });
        bench.benchmark('calibrated', {
            kind: 'runtime',
            workloads: [ bench.workload('one', {}) ],
            measurement,
            measure({ sample }) {
                scope.assert(
                    types.equal<IsEqual<typeof sample, bench.BenchmarkSample<bench.MeasurementSample>>, true>()
                );
                return sample
                    .measure(function readReference() {
                        return 1;
                    })
                    .metrics;
            },
            diagnosticMetrics: [],
            budgets: { one: { durationMicroseconds: { maximum: 100 } } }
        });
        scope.assert(
            types.equal<IsEqual<typeof standard.calibratedMeasurement, typeof bench.calibratedMeasurement>, true>()
        );
        return scope.assert.collect();
    }),
    test('preserves asynchronous and process sample inference', function (scope) {
        const calibration = bench.cpuCalibration();
        const asyncStrategy = bench.calibratedMeasurement(bench.asyncMeasurementStrategy([]), {
            value: { calibration, scaling: 'inverse' }
        });
        bench.benchmark('async', {
            kind: 'runtime',
            workloads: [ bench.workload('one', {}) ],
            measurement: asyncStrategy,
            measure({ sample }) {
                scope.assert(
                    types.equal<IsEqual<typeof sample, bench.BenchmarkSample<bench.AsyncMeasurementSample>>, true>()
                );
                return { value: 1 };
            },
            diagnosticMetrics: [],
            budgets: { one: { value: { maximum: 100 } } }
        });
        const processStrategy = bench.calibratedMeasurement(bench.processMeasurement({ instrumentation: 'off' }), {
            durationMicroseconds: { calibration, scaling: 'proportional' }
        });
        bench.benchmark('process', {
            kind: 'startup',
            workloads: [ bench.workload('one', {}) ],
            measurement: processStrategy,
            measure({ sample }) {
                scope.assert(types.equal<IsEqual<typeof sample, bench.BenchmarkSample<bench.ProcessSample>>, true>());
                return { durationMicroseconds: 1 };
            },
            diagnosticMetrics: [],
            budgets: { one: { durationMicroseconds: { maximum: 100 } } }
        });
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
        bench.defineCalibrationResource({
            workload: bench.workload('reference', {}),
            version: '1',
            unit: 'microseconds',
            dependencies: { value },
            measurement: bench.wallClockMeasurement(),
            measure({ dependencies, sample }) {
                scope.assert(types.equal<typeof dependencies.value, number>());
                scope.assert(
                    types.equal<IsEqual<typeof sample, bench.BenchmarkSample<bench.MeasurementSample>>, true>()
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
