import { suite, test } from '@overkill-dev/test';
import { readReference } from './performance-evidence.ts';

export const testNode = suite('performance reference evidence', [
    test('shares timing and memory thresholds across platforms and Node versions', function (scope) {
        const reference = {
            version: 4,
            host: { platform: 'foreign', architecture: 'foreign', node: 'v0.0.0' },
            samples: 20,
            thresholds: { startup: { durationMicroseconds: 50, peakResidentBytes: 80 } }
        };
        scope.assert.deepEqual(readReference(reference), {
            startup: { durationMicroseconds: 50, peakResidentBytes: 80 }
        });
        return scope.assert.collect();
    })
]);
