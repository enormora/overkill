import type { IsEqual } from 'type-fest';
import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import { workload } from './workload.ts';

export const testNode = suite('workload descriptor types', [
    test('preserves literal JSON inputs', function (scope) {
        const firstValue = 1;
        const secondValue = 2;
        const small = workload('small', { nested: { values: [ firstValue, secondValue ] } });
        scope.assert(types.equal<typeof small.name, 'small'>());
        scope.assert(
            types.equal<
                IsEqual<typeof small.parameters.nested.values, readonly [typeof firstValue, typeof secondValue]>,
                true
            >()
        );
        return scope.assert.collect();
    }),
    test('makes mutable JSON inputs readonly', function (scope) {
        const mutable = { nested: { values: [ 1, 2 ] } };
        const snapshot = workload('mutable', mutable);
        scope.assert(types.equal<IsEqual<typeof snapshot.parameters.nested.values, readonly number[]>, true>());
        return scope.assert.collect();
    })
]);
