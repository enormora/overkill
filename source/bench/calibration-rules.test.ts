import { suite, test } from '@overkill-dev/test';

import { referenceResource } from '../test-support/normalized-machine.ts';
import { cpuCalibration, processCpuCollector } from '../packages/bench/bench.entry-point.ts';
import { resolveCalibrationRules } from './calibration-rules.ts';
import { measurementStrategy, wallClockMeasurement } from './measurement-strategy.ts';
import { processMeasurement } from './process-measurement.ts';
import { withMeasurementTarget, defaultMeasurementTarget } from './measurement-target.ts';

const calibration = referenceResource(100, function () {
    return undefined;
});

export const testNode = suite('calibration rules', [
    test('relates declared timing and native CPU metrics to the CPU reference', function (scope) {
        const rules = resolveCalibrationRules({
            measurement: measurementStrategy([ processCpuCollector() ]),
            metrics: new Set([ 'bytes', 'durationMicroseconds', 'operationsPerSecond', 'processCpuTotalMicroseconds' ]),
            limits: []
        });
        scope.assert.deepEqual(rules, {
            durationMicroseconds: { calibration: cpuCalibration(), scaling: 'proportional' },
            operationsPerSecond: { calibration: cpuCalibration(), scaling: 'inverse' },
            processCpuTotalMicroseconds: { calibration: cpuCalibration(), scaling: 'proportional' }
        });
        return scope.assert.collect();
    }),
    test('relates CPU metrics of measured processes to the CPU reference', function (scope) {
        const rules = resolveCalibrationRules({
            measurement: processMeasurement({ instrumentation: 'node' }),
            metrics: new Set([ 'cpuTotalMicroseconds', 'processCpuTotalMicroseconds' ]),
            limits: []
        });
        scope.assert.deepEqual(rules, {
            cpuTotalMicroseconds: { calibration: cpuCalibration(), scaling: 'proportional' },
            processCpuTotalMicroseconds: { calibration: cpuCalibration(), scaling: 'proportional' }
        });
        return scope.assert.collect();
    }),
    test('does not treat custom units as CPU time merely because the metric name matches', function (scope) {
        const collector = processCpuCollector();
        const rules = resolveCalibrationRules({
            measurement: measurementStrategy([ {
                ...collector,
                metrics: collector.metrics.map(function customUnit(metric) {
                    return { ...metric, unit: 'bytes' };
                })
            } ]),
            metrics: new Set([ 'processCpuTotalMicroseconds' ]),
            limits: []
        });
        scope.assert.deepEqual(rules, {});
        return scope.assert.collect();
    }),
    test('does not relate timings of a raw target to the CPU reference', function (scope) {
        const target = { ...defaultMeasurementTarget(), normalization: 'raw' as const };
        const rules = resolveCalibrationRules({
            measurement: withMeasurementTarget(target, wallClockMeasurement()),
            metrics: new Set([ 'durationMicroseconds' ]),
            limits: []
        });
        scope.assert.deepEqual(rules, {});
        return scope.assert.collect();
    }),
    test('prefers the reference of a ratio limit and scales throughput inversely', function (scope) {
        const rules = resolveCalibrationRules({
            measurement: wallClockMeasurement(),
            metrics: new Set([ 'bytes', 'durationMicroseconds', 'operationsPerSecond' ]),
            limits: [ {
                bytes: [ { maximum: 5 }, { maximumRatio: 2, relativeTo: calibration } ],
                operationsPerSecond: { minimumRatio: 2, relativeTo: calibration }
            } ]
        });
        scope.assert.deepEqual(rules, {
            durationMicroseconds: { calibration: cpuCalibration(), scaling: 'proportional' },
            bytes: { calibration, scaling: 'proportional' },
            operationsPerSecond: { calibration, scaling: 'inverse' }
        });
        return scope.assert.collect();
    }),
    test('rejects different references for the same metric across workloads', function (scope) {
        scope.assert.throws(function () {
            resolveCalibrationRules({
                measurement: wallClockMeasurement(),
                metrics: new Set([ 'bytes' ]),
                limits: [
                    { bytes: { maximumRatio: 2, relativeTo: calibration } },
                    { bytes: { maximumRatio: 2, relativeTo: cpuCalibration() } }
                ]
            });
        }, { message: 'Ratio limits for bytes require the same calibration resource.' });
        return scope.assert.collect();
    })
]);
