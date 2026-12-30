import { suite, test } from '@overkill-dev/test';

import { schemaIssueMessage } from '../test-support/schema-issue-message.ts';
import { runResultFactory } from '../test-support/run-result-factory.ts';
import { parseRunnerResult, runnerResult } from './runner-result.ts';

export const testNode = suite('runner maintenance diagnostics', [
    test('preserves engine verdicts and diagnostic messages', function (scope) {
        const result = {
            context: { id: null, startedAt: null, facts: null },
            ...runResultFactory.build(),
            maintenanceDiagnostics: [ 'History maintenance failed: denied' ]
        };
        const returned = runnerResult(result);
        scope.assert.equal(returned.status, result.status);
        scope.assert.equal(returned.runnerErrors, result.runnerErrors);
        scope.assert.deepEqual(returned.maintenanceDiagnostics, result.maintenanceDiagnostics);
        scope.assert.deepEqual(parseRunnerResult(returned).maintenanceDiagnostics, result.maintenanceDiagnostics);
        return scope.assert.collect();
    }),
    test('unrecorded engine results receive empty maintenance diagnostics', function (scope) {
        scope.assert.deepEqual(runnerResult(runResultFactory.build()).maintenanceDiagnostics, []);
        return scope.assert.collect();
    }),
    test('rejects invalid returned diagnostic payloads', function (scope) {
        scope.assert.throws(function () {
            return parseRunnerResult({
                context: {
                    id: null,
                    startedAt: null,
                    facts: null
                },
                ...runResultFactory.build(),
                maintenanceDiagnostics: [ 42 ]
            });
        }, {
            message: schemaIssueMessage([ {
                expected: 'string',
                code: 'invalid_type',
                path: [ 'maintenanceDiagnostics', 0 ],
                message: 'Invalid input: expected string, received number'
            } ])
        });
        return scope.assert.collect();
    })
]);
