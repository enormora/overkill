import { test } from '../../../packages/test/test.entry-point.ts';

import { defineResource, withResource } from '../../../packages/test/resources.entry-point.ts';

const retry = defineResource({
    acquire() {
        return {};
    },
    dispose: null,
    name: 'retry',
    requirements: [],
    scope: 'per-case'
});

let attempts = 0;

export const testNode = test(
    'retry before hard timeout',
    withResource(retry, async function (scope) {
        attempts += 1;
        const evidence = await scope.attachments.open({
            kind: 'text',
            mediaType: 'text/plain',
            name: 'retry-evidence'
        });
        await evidence.write(`retry evidence ${attempts}`);
        await evidence.close();
        await scope.yieldToNextTurn();
        if (attempts > 1) {
            Atomics.wait(new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)), 0, 0);
        }
        scope.assert.fail();
        return scope.assert.collect();
    })
);
