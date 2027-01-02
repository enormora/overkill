import { suite, test } from '@overkill-dev/test';
import { functionMeasurement } from './function-measurement.ts';
import { defaultMeasurementTarget, readMeasurementTarget } from './measurement-target.ts';
import { threadCpuCollector } from './native-metric-collectors.ts';
import { runtimeHealthCollector } from './runtime-health-collector.ts';

export const testNode = suite('function measurement', [
    test('stays synchronous with synchronous collectors', function (scope) {
        scope.assert.equal(functionMeasurement({ collectors: [ threadCpuCollector() ] }).mode, 'sync');
        return scope.assert.collect();
    }),
    test('becomes asynchronous with one asynchronous collector', function (scope) {
        const collectors = [ threadCpuCollector(), runtimeHealthCollector() ];
        scope.assert.equal(functionMeasurement({ collectors }).mode, 'async');
        return scope.assert.collect();
    }),
    test('measures the requested target', function (scope) {
        const target = defaultMeasurementTarget();
        scope.assert.equal(readMeasurementTarget(functionMeasurement({ target })), target);
        return scope.assert.collect();
    })
]);
