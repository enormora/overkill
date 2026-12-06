import type { IsEqual } from 'type-fest';
import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import type { calibratedMeasurement } from '../test/bench.entry-point.ts';
import { defineResource } from '../resources/resources.entry-point.ts';
import {
    calibratedMeasurement as benchCalibratedMeasurement,
    wallClockMeasurement,
    asyncMeasurementStrategy,
    cpuCalibration,
    benchmark,
    workload,
    type BenchmarkSample,
    type MeasurementSample,
    type AsyncMeasurementSample,
    processMeasurement,
    type ProcessSample,
    defineCalibrationResource
} from './bench.entry-point.ts';

export const testNode = suite('calibrated measurement inference', [
    test('preserves synchronous sample inference', function (scope) {
        const measurement = benchCalibratedMeasurement(wallClockMeasurement(), {
            durationMicroseconds: { calibration: cpuCalibration(), scaling: 'proportional' }
        });
        benchmark('calibrated', {
            kind: 'runtime',
            workloads: [ workload('one', {}) ],
            measurement,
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
            budgets: { one: { durationMicroseconds: { maximum: 100 } } }
        });
        scope.assert(
            types.equal<IsEqual<typeof calibratedMeasurement, typeof benchCalibratedMeasurement>, true>()
        );
        return scope.assert.collect();
    }),
    test('preserves asynchronous and process sample inference', function (scope) {
        const calibration = cpuCalibration();
        const asyncStrategy = benchCalibratedMeasurement(asyncMeasurementStrategy([]), {
            value: { calibration, scaling: 'inverse' }
        });
        benchmark('async', {
            kind: 'runtime',
            workloads: [ workload('one', {}) ],
            measurement: asyncStrategy,
            measure({ sample }) {
                scope.assert(
                    types.equal<IsEqual<typeof sample, BenchmarkSample<AsyncMeasurementSample>>, true>()
                );
                return { value: 1 };
            },
            diagnosticMetrics: [],
            budgets: { one: { value: { maximum: 100 } } }
        });
        const processStrategy = benchCalibratedMeasurement(processMeasurement({ instrumentation: 'off' }), {
            durationMicroseconds: { calibration, scaling: 'proportional' }
        });
        benchmark('process', {
            kind: 'startup',
            workloads: [ workload('one', {}) ],
            measurement: processStrategy,
            measure({ sample }) {
                scope.assert(types.equal<IsEqual<typeof sample, BenchmarkSample<ProcessSample>>, true>());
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
