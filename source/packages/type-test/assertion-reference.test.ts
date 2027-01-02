import { suite, test } from '@overkill-dev/test';

import {
    getCompositeAssertionReferenceRecord,
    unknownSourceLocation
} from '../engine/assertion-protocol.entry-point.ts';
import { types } from './type-test.entry-point.ts';

const { signal } = new AbortController();

export const testNode = suite('native type assertion references', [
    test('fails ordinary execution instead of reporting a successful erased check', function (scope) {
        const reference = types.of<string>().equal<number>();
        scope.assert.throws(function () {
            return getCompositeAssertionReferenceRecord(reference).run({
                message: null,
                parameters: [],
                signal,
                source: 'assert',
                sourceLocations: [ unknownSourceLocation ]
            });
        }, { message: 'Type assertion "equal" requires the type-test family; ordinary execution cannot check it.' });
        return scope.assert.collect();
    }),
    test('keeps negation and key checks checker-only', function (scope) {
        scope.assert.throws(function () {
            return getCompositeAssertionReferenceRecord(types.of<string>().notEqual<number>()).run({
                message: null,
                parameters: [],
                signal,
                source: 'assert',
                sourceLocations: [ unknownSourceLocation ]
            });
        }, { message: 'Type assertion "notEqual" requires the type-test family; ordinary execution cannot check it.' });
        scope.assert.throws(function () {
            return getCompositeAssertionReferenceRecord(types.of<{ readonly value: number; }>().hasKey<'value'>()).run({
                message: null,
                parameters: [],
                signal,
                source: 'assert',
                sourceLocations: [ unknownSourceLocation ]
            });
        }, { message: 'Type assertion "hasKey" requires the type-test family; ordinary execution cannot check it.' });
        return scope.assert.collect();
    })
]);
