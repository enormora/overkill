import { suite, test } from '@overkill-dev/test';

import type { RunnerError } from '../engine/run-result.ts';
import { omitStreamedErrors } from './run-result-reporting.ts';

function fixtureError(message: string, attempt: number): RunnerError {
    return {
        attributedTo: { file: 'case.ts', params: null, suite: [], title: 'case' },
        attributedToAttempt: { index: attempt },
        cause: new Error('connection refused'),
        diagnostics: [],
        message,
        subtype: 'fixture'
    };
}

export const testNode = suite('Streamed runner errors', [
    test('omits a result error that was streamed as an equal copy', function (scope) {
        const result = omitStreamedErrors([ fixtureError('failed', 0) ], [ fixtureError('failed', 0) ]);
        scope.assert.deepEqual(result, []);
        return scope.assert.collect();
    }),
    test('keeps a result error that was never streamed', function (scope) {
        const lateError = fixtureError('late', 0);
        const result = omitStreamedErrors([ fixtureError('failed', 0), lateError ], [ fixtureError('failed', 0) ]);
        scope.assert.deepEqual(result, [ lateError ]);
        return scope.assert.collect();
    }),
    test('keeps the second occurrence when only one was streamed', function (scope) {
        const repeated = fixtureError('failed', 0);
        const result = omitStreamedErrors([ repeated, repeated ], [ fixtureError('failed', 0) ]);
        scope.assert.deepEqual(result, [ repeated ]);
        return scope.assert.collect();
    }),
    test('keeps the same failure of another attempt', function (scope) {
        const retried = fixtureError('failed', 1);
        scope.assert.deepEqual(omitStreamedErrors([ retried ], [ fixtureError('failed', 0) ]), [ retried ]);
        return scope.assert.collect();
    })
]);
