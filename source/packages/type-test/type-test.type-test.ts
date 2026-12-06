import { test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';

import type { TestScope } from '../engine/engine.entry-point.ts';
import type { types as sourceTypes } from './type-test.entry-point.ts';

declare const testScope: TestScope;
declare const typesUnderTest: typeof sourceTypes;

export const testNode = test('comparison references are assert-only and take no runtime operands', function (scope) {
    scope.assert(types.acceptsCall, function () {
        testScope.assert(typesUnderTest.equal<string, number>());
    });
    scope.assert(types.rejectsCall('argument-count'), function () {
        testScope.require(typesUnderTest.equal<string, string>());
    });
    scope.assert(types.rejectsCall('argument-type'), async function () {
        return testScope.assert(typesUnderTest.assignableTo<string, unknown>(), 'value');
    });
    scope.assert(types.acceptsCall, function () {
        testScope.assert(typesUnderTest.hasKey<{ readonly value: string; }, 'value'>());
    });
    scope.assert(types.rejectsCall('argument-count'), function () {
        typesUnderTest.hasKey<{ readonly value: string; }, 'other' | 'value'>();
    });
    return scope.assert.collect();
});
