import { table, type TestScope, suite, test } from '@overkill-dev/test';

import { passingResult, runCommandLine } from '../../test-support/command-line-test-driver.ts';

export const testNode = suite('CLI debug requests', [
    test(
        'standalone debug scopes preserve selection and repeated selectors',
        async function (scope: TestScope) {
            const result = await runCommandLine(
                [ 'run', '--debug-scope', 'title=first', '--debug-scope', 'title=second' ],
                passingResult()
            );
            scope.assert.deepEqual(result.exitCodes, [ 0 ]);
            const request = result.runRequests[0]?.runRequest;
            scope.require.defined(request);
            scope.assert.deepEqual(request.debug, { mode: 'selected', selectors: [ 'title=first', 'title=second' ] });
            scope.assert.deepEqual(request.selection, { kind: 'all' });
            return scope.assert.collect();
        }
    ),
    test('enables all debug scopes for an ordinary run', async function (scope: TestScope) {
        const result = await runCommandLine([ 'run', '--debug' ], passingResult());
        const [ request ] = result.runRequests;
        scope.require.defined(request);
        scope.assert.deepEqual(result.exitCodes, [ 0 ]);
        scope.assert.deepEqual(request.runRequest.debug, { mode: 'all', selectors: [] });
        return scope.assert.collect();
    }),
    test('enables all debug scopes for a benchmark run', async function (scope: TestScope) {
        const result = await runCommandLine([ 'bench', 'run', '--debug' ], passingResult());
        const [ request ] = result.benchmarkRunRequests;
        scope.require.defined(request);
        scope.assert.deepEqual(result.exitCodes, [ 0 ]);
        scope.assert.deepEqual(request.runRequest.debug, { mode: 'all', selectors: [] });
        return scope.assert.collect();
    }),
    table({
        title: 'reports invalid debug arguments as usage errors',
        cases: [
            [ 'run', '--debug', '--debug-scope', 'title=case' ],
            [ 'run', '--debug-scope', 'invalid' ],
            [ 'run', '--debug-scope', '' ],
            [ 'run', '--debug-scope' ]
        ],
        caseTitle(args) {
            return JSON.stringify(args);
        },
        async test(scope) {
            const args = scope.parameters;

            const result = await runCommandLine(args, passingResult());
            scope.assert.deepEqual(result.exitCodes, [ 3 ]);
            scope.assert.equal(result.runRequests.length, 0);
            return scope.assert.collect();
        }
    })
]);
