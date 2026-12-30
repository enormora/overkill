import { stripVTControlCharacters } from 'node:util';
import { suite, test, type TestScope } from '@overkill-dev/test';

import { passingResult, runCommandLine } from '../../test-support/command-line-test-driver.ts';
import { argumentErrorText } from '../../test-support/command-line-output.ts';

export const testNode = suite('Overkill CLI capture', [
    test('parses no-capture for run', async function (scope: TestScope) {
        const result = await runCommandLine([ 'run', '--no-capture', 'source/a.test.ts' ], passingResult());
        const [ commandLineRequest ] = result.runRequests;

        scope.assert.deepEqual(result.exitCodes, [ 0 ]);
        scope.require.defined(commandLineRequest);
        scope.assert.equal(commandLineRequest.runRequest.capture, 'live');
        scope.assert.deepEqual(commandLineRequest.runRequest.paths, [ 'source/a.test.ts' ]);

        return scope.assert.collect();
    }),
    test('maps no-capture on list to an argument error', async function (scope) {
        const result = await runCommandLine([ 'list', '--no-capture', 'source/a.test.ts' ], passingResult());

        scope.assert.deepEqual(result.exitCodes, [ 3 ]);
        scope.assert.equal(result.listRequests.length, 0);
        scope.assert.equal(result.stdout, '');
        scope.assert.equal(
            stripVTControlCharacters(result.stderr),
            argumentErrorText('list', '--no-capture source/a.test.ts', 'Unknown arguments')
        );

        return scope.assert.collect();
    })
]);
