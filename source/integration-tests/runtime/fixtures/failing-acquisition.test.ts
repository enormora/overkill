import { defineResource, withResource } from '../../../packages/test/resources.entry-point.ts';
import { test } from '../../../packages/test/test.entry-point.ts';

const database = defineResource({
    name: 'database',
    scope: 'per-case',
    requirements: [],
    acquire() {
        throw new Error('connection refused');
    },
    dispose: null
});

export const testNode = test(
    'uses the database',
    withResource(database, function (scope) {
        return scope.assert.collect();
    })
);
