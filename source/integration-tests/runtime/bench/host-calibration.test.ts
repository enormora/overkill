import { suite, test } from '@overkill-dev/test';
import { z } from 'zod/v4';

import {
    calibrateBenchmarkHost,
    normalizeBenchmarkDuration,
    readBenchmarkMachine
} from '../../../packages/run/benchmark-calibration.entry-point.ts';

const recordedReference = z.object({
    checksum: z.literal(128_287_119),
    iterations: z.literal(2_000_000),
    medianMicroseconds: z.number().positive(),
    samplesMicroseconds: z.array(z.number().positive()).length(7),
    workload: z.literal('integer-mix-v1')
});

export const testNode = suite('benchmark calibration', [
    test('records real reference samples and stable machine attribution', function (scope) {
        const first = calibrateBenchmarkHost();
        const second = calibrateBenchmarkHost();
        if (first.kind !== 'comparable' || second.kind !== 'comparable') {
            throw new Error('Reference calibration was not comparable.');
        }
        scope.assert.equal(first.machineClass, second.machineClass);
        scope.assert.equal(readBenchmarkMachine().machineClass, first.machineClass);
        const reference = recordedReference.parse(first.context);
        scope.assert.equal(
            reference.medianMicroseconds,
            reference
                .samplesMicroseconds
                .toSorted(function byDuration(left, right) {
                    return left - right;
                })[3]
        );
        scope.assert.equal(
            normalizeBenchmarkDuration({
                actualCalibration: first,
                baselineCalibration: first,
                durationMicroseconds: 123
            }),
            123
        );
        return scope.assert.collect();
    })
]);
