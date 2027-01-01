import { runInNewContext } from 'node:vm';
import { types as runtimeTypes } from 'node:util';
import { suite, test } from '@overkill-dev/test';

import { createAsyncMeasurementSample, createMeasurementSample } from '../../../bench/measurement-region.ts';
import {
    asyncMeasurementStrategy,
    measurementStrategy,
    wallClockMeasurement
} from '../../../bench/measurement-strategy.ts';
import {
    memoryCollector,
    processCpuCollector,
    processResourceCollector,
    threadCpuCollector
} from '../../../bench/native-metric-collectors.ts';
import { runtimeHealthCollector } from '../../../bench/runtime-health-collector.ts';

export const testNode = suite('native measurement regions', [
    test('awaits promises created in another JavaScript context', async function (scope) {
        const foreign: unknown = runInNewContext('Promise.resolve(7)');
        if (!runtimeTypes.isPromise(foreign)) {
            throw new TypeError('Expected a native promise from the other context.');
        }
        const lifecycle = createMeasurementSample(wallClockMeasurement(), scope.signal);
        const returned = lifecycle.sample.measure(async function readForeignPromise() {
            return foreign;
        });
        scope.assert.true(returned instanceof Promise);
        const measured = await returned;
        scope.assert.equal(measured.value, 7);
        lifecycle.ensureMeasured();
        return scope.assert.collect();
    }),
    test(
        'reports native counter units and scopes without attributing process data to a thread',
        function (scope) {
            const lifecycle = createMeasurementSample(
                measurementStrategy([
                    threadCpuCollector(),
                    processCpuCollector(),
                    memoryCollector(),
                    processResourceCollector()
                ]),
                scope.signal
            );
            const measured = lifecycle.sample.measure(function () {
                return new Uint8Array(4096);
            });
            scope.assert.equal(measured.value.length, 4096);
            for (
                const [ name, field, expected ] of [
                    [ 'threadCpuTotalMicroseconds', 'scope', 'thread' ],
                    [ 'processCpuTotalMicroseconds', 'scope', 'process' ],
                    [ 'residentSetBytes', 'scope', 'process' ],
                    [ 'heapUsedBytesDelta', 'unit', 'bytes' ],
                    [ 'processMaximumResidentSetBytes', 'unit', 'bytes' ],
                    [ 'fsReadDelta', 'unit', 'count' ]
                ] as const
            ) {
                scope.assert.equal(measured.metrics[name]?.provenance[field], expected);
            }
            const provenanceFields = Object.values(measured.metrics).map(function describeFields({ provenance }) {
                return Object
                    .keys(provenance)
                    .toSorted(function (left, right) {
                        return left.localeCompare(right);
                    })
                    .join(', ');
            });
            scope.assert.deepEqual(new Set(provenanceFields), new Set([ 'collector, scope, unit' ]));
            return scope.assert.collect();
        }
    ),
    test(
        'primes observers without inventing loop observations for synchronous work',
        async function (scope) {
            const lifecycle = createAsyncMeasurementSample(
                asyncMeasurementStrategy([ runtimeHealthCollector() ]),
                scope.signal
            );
            const measured = await lifecycle.sample.measure(function () {
                return 'complete';
            });
            scope.assert.equal(measured.value, 'complete');
            scope.assert.equal(measured.metrics.eventLoopDelayMeanMicroseconds?.provenance.scope, 'runtime');
            scope.assert.equal(measured.metrics.eventLoopDelayMeanMicroseconds?.availability, 'unavailable');
            scope.assert.equal(measured.metrics.gcObservedDurationMicroseconds?.provenance.unit, 'microseconds');
            return scope.assert.collect();
        }
    )
]);
