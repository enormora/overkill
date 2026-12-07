import { test } from '@overkill-dev/test';

import { expectedReferenceChecksum, referenceChecksum } from './cpu-reference-workload.ts';

export const testNode = test('CPU reference workload produces its versioned checksum', function (scope) {
    scope.assert.equal(referenceChecksum(), expectedReferenceChecksum);
    return scope.assert.collect();
});
