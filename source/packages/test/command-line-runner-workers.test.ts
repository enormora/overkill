import { stripVTControlCharacters } from 'node:util';
import { suite, table, test, type TestScope } from '@overkill-dev/test';

import { passingResult, runCommandLine } from '../../test-support/command-line-test-driver.ts';
import { argumentErrorText } from '../../test-support/command-line-output.ts';

export const testNode = suite({
    title: 'Overkill CLI workers',

    children: [
        test({
            title: 'parses worker count for run commands',

            async body(
                scope: TestScope
            ) {
                const result = await runCommandLine(
                    [ 'run', '--workers', '4', 'source/a.test.ts' ],
                    passingResult()
                );
                const [ commandLineRequest ] = result.runRequests;

                scope.require.defined(commandLineRequest);
                scope.assert.equal(commandLineRequest.runRequest.workers, 4);

                return scope.assert.collect();
            }
        }),
        table({
            title: 'rejects invalid worker counts',
            cases: [ '0', '-1', '1.5', '9007199254740992' ],
            caseTitle: String,
            async test(scope) {
                const workers = scope.parameters;
                const result = await runCommandLine([ 'run', '--workers', workers ], passingResult());

                scope.assert.deepEqual(
                    {
                        exitCodes: result.exitCodes,
                        runRequests: result.runRequests,
                        runnerLoadCount: result.runnerLoadCount
                    },
                    { exitCodes: [ 3 ], runRequests: [], runnerLoadCount: 0 }
                );
                scope.assert.equal(
                    stripVTControlCharacters(result.stderr),
                    argumentErrorText(
                        'run',
                        `--workers ${workers}`,
                        `Worker count must be a positive safe integer: ${workers}`
                    )
                );

                return scope.assert.collect();
            }
        }),
        test({
            title: 'rejects worker count for list commands',

            async body(
                scope
            ) {
                const result = await runCommandLine([ 'list', '--workers', '2' ], passingResult());

                scope.assert.deepEqual(result.exitCodes, [ 3 ]);
                scope.assert.equal(result.listRequests.length, 0);
                scope.assert.equal(
                    stripVTControlCharacters(result.stderr),
                    argumentErrorText('list', '--workers 2', 'Unknown arguments')
                );

                return scope.assert.collect();
            }
        })
    ]
});
