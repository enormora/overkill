import { suite, test } from '@overkill-dev/test';

import {
    normalizeBenchmarkDuration,
    type ComparableCalibration
} from '../packages/run/benchmark-calibration.entry-point.ts';

function referenceCalibration(machineClass: string, medianMicroseconds: number): ComparableCalibration {
    return {
        kind: 'comparable',
        machineClass,
        metadata: {},
        context: {
            checksum: 42,
            iterations: 2_000_000,
            medianMicroseconds,
            samplesMicroseconds: Array.from({ length: 7 }, function () {
                return medianMicroseconds;
            }),
            workload: 'integer-mix-v1'
        }
    };
}

export const testNode = suite('benchmark duration normalization', [
    test('normalizes durations only through explicit matching-class calibration', function (scope) {
        const actualCalibration = referenceCalibration('cpu-a', 200);
        const baselineCalibration = referenceCalibration('cpu-a', 100);
        scope.assert.equal(
            normalizeBenchmarkDuration({ actualCalibration, baselineCalibration, durationMicroseconds: 50 }),
            25
        );
        scope.assert.throws(
            function () {
                return normalizeBenchmarkDuration({
                    actualCalibration,
                    baselineCalibration: referenceCalibration('cpu-b', 100),
                    durationMicroseconds: 50
                });
            },
            { message: 'Benchmark durations cannot be normalized across machine classes.' }
        );
        scope.assert.throws(
            function () {
                return normalizeBenchmarkDuration({
                    actualCalibration,
                    baselineCalibration: { ...baselineCalibration, context: {} },
                    durationMicroseconds: 50
                });
            },
            { name: 'ZodError' }
        );
        scope.assert.throws(
            function () {
                return normalizeBenchmarkDuration({ actualCalibration, baselineCalibration, durationMicroseconds: -1 });
            },
            { message: 'Benchmark duration must be a finite, nonnegative number.' }
        );
        return scope.assert.collect();
    })
]);
