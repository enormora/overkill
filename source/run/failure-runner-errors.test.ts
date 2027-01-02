import { suite, test } from '@overkill-dev/test';

import { runnerErrorsFromFailure } from './failure-runner-errors.ts';
import { ReportedCollectionError, RunCollectionError } from './run-errors.ts';

export const testNode = suite('runner errors from a failure', [
    test('keeps every reported collection error', function (scope) {
        const firstFailure = new RunCollectionError('first', { cause: null }, 'loader');
        const secondFailure = new RunCollectionError('second', { cause: null }, 'permission');
        const failure = new ReportedCollectionError(
            [ firstFailure.runnerError(), secondFailure.runnerError() ],
            { cause: null }
        );

        scope.assert.deepEqual(runnerErrorsFromFailure(failure), [
            firstFailure.runnerError(),
            secondFailure.runnerError()
        ]);

        return scope.assert.collect();
    }),
    test('uses a thrown primitive as the message', function (scope) {
        scope.assert.equal(runnerErrorsFromFailure('plain')[0].message, 'plain');

        return scope.assert.collect();
    }),
    test('keeps the members of an aggregate failure', function (scope) {
        const [ runnerError ] = runnerErrorsFromFailure(
            new AggregateError([ new Error('member') ], 'aggregate', { cause: new Error('root') })
        );

        scope.assert.partialDeepEqual<unknown, unknown>(runnerError, {
            message: 'aggregate: member: root',
            cause: { cause: { message: 'root' }, errors: [ { message: 'member' } ] }
        });

        return scope.assert.collect();
    })
]);
