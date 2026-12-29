import type { IsEqual } from 'type-fest';
import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import type { IsAssignable } from '../../test-support/type-relations.ts';

type HostRoot = Readonly<typeof import('./test.entry-point.ts')>;
type InPageRoot = Readonly<typeof import('./in-page.entry-point.ts')>;
type HostResources = Readonly<typeof import('./resources.entry-point.ts')>;
type InPageResources = Readonly<typeof import('./resources-in-page.entry-point.ts')>;

export const testNode = suite('In-page edition types', [
    test('exports the same root names', function (scope) {
        scope.assert(types.equal<IsEqual<keyof InPageRoot, keyof HostRoot>, true>());
        return scope.assert.collect();
    }),
    test('accepts root authoring written for the host', function (scope) {
        scope.assert(types.equal<IsAssignable<InPageRoot, HostRoot>, true>());
        return scope.assert.collect();
    }),
    test('exports the same resource names', function (scope) {
        scope.assert(types.equal<IsEqual<keyof InPageResources, keyof HostResources>, true>());
        return scope.assert.collect();
    }),
    test('accepts resources written for the host', function (scope) {
        scope.assert(types.equal<IsAssignable<InPageResources, HostResources>, true>());
        return scope.assert.collect();
    })
]);
