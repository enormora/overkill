import { defineResource, withResource } from '../../../packages/test/resources.entry-point.ts';
import { suite, test } from '../../../packages/test/test.entry-point.ts';

const stalled = defineResource({
    name: 'stalled',
    scope: 'per-run',
    requirements: [],
    acquire() {
        return null;
    },
    deserializeHandle() {
        return null;
    },
    async dispose() {
        await new Promise<void>(function neverSettle() {
            return undefined;
        });
    },
    serializeHandle() {
        return null;
    }
});

export const testNode = suite('stalled disposal', [
    test(
        'passes before the disposal stalls',
        withResource(stalled, (scope) => {
            scope.assert.equal(scope.resources.stalled, null);

            return scope.assert.collect();
        })
    )
]);
