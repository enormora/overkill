import { defineMacro, suite, test } from '../../../packages/test/test.entry-point.ts';
import { defineResource, withResources } from '../../../packages/test/resources.entry-point.ts';
import { recordComponentVersions } from '../../../packages/resources/resource-composition.entry-point.ts';

const service = defineResource({
    name: 'versioned service',
    scope: 'shared-per-worker',
    requirements: [],
    acquire() {
        recordComponentVersions([ { name: 'server', version: '1.2.3' }, { name: 'client', version: null } ]);
        return { ready: true };
    },
    dispose: null
});

const defineServiceCase = defineMacro(function (title: string) {
    return test(
        title,
        withResources({ service }, function (scope) {
            scope.assert.true(scope.resources.service.ready);
            return scope.assert.collect();
        })
    );
});

export const testNode = suite('versioned service', [
    defineServiceCase('first consumer'),
    defineServiceCase('second consumer')
]);
