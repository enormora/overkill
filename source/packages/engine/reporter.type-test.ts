import { suite, test } from '../test/test.entry-point.ts';
import { types } from '../type-test/type-test.entry-point.ts';
import { isEqualTo } from '../../test-support/type-relations.ts';
import { ReporterSinkConflictError } from './engine.entry-point.ts';

export const testNode = suite('ReporterSinkConflictError', [
    test('is exported as a typed reporter configuration failure', function (scope) {
        const inferredResult = isEqualTo<ReporterSinkConflictError>()(new ReporterSinkConflictError('conflict'));
        scope.assert(types.equal<typeof inferredResult, true>());
        return scope.assert.collect();
    })
]);
