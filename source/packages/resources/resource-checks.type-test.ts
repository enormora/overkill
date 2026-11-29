import { suite, test } from '../test/test.entry-point.ts';
import type { IsEqual } from 'type-fest';
import { types } from '../type-test/type-test.entry-point.ts';
import { isEqualTo } from '../../test-support/type-relations.ts';
import {
    defineResource,
    withResourceChecks,
    ResourceCheckError,
    type ResourceCheckSnapshot
} from './resources.entry-point.ts';

const owner = defineResource({
    name: 'observed-service',
    scope: 'per-run',
    requirements: [],
    acquire() {
        return { secret: 'owner' };
    },
    dispose: null,
    serializeHandle() {
        return { url: 'http://localhost' };
    },
    deserializeHandle() {
        return { url: 'http://localhost' };
    }
});

export const testNode = suite('Resource check scopes and verdicts', [
    test('resource checks retain descriptor inference and receive the owner handle', function (scope) {
        const observed = withResourceChecks(owner, function (context) {
            scope.assert(types.equal<typeof context.handle.secret, string>());
            scope.assert(types.lacksKey<typeof context.handle, 'url'>());
            context.cleanup.defer(function (signal) {
                scope.assert(types.equal<IsEqual<typeof signal, AbortSignal>, true>());
            });
            return {
                prepare() {
                    return undefined;
                },
                finalize() {
                    return { kind: 'complete' };
                }
            };
        });
        scope.assert(types.equal<IsEqual<typeof observed, typeof owner>, true>());
        return scope.assert.collect();
    }),
    test('standalone errors retain owner and interval evidence', function (scope) {
        const error = new ResourceCheckError('Resource checks failed.', { resourceChecks: [], errors: [] });
        const inferredResult3 = isEqualTo<readonly ResourceCheckSnapshot[]>()(error.resourceChecks());
        scope.assert(types.equal<typeof inferredResult3, true>());
        scope.assert(
            types.equal<
                ResourceCheckSnapshot['owner']['scope'],
                'per-case' | 'per-file' | 'per-run' | 'per-suite' | 'shared-per-worker'
            >()
        );
        return scope.assert.collect();
    })
]);
