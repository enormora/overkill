import { stripVTControlCharacters } from 'node:util';
import { suite, test, type TestScope } from '@overkill-dev/test';

import { passingResult, runCommandLine } from '../../test-support/command-line-test-driver.ts';
import { argumentErrorText } from '../../test-support/command-line-output.ts';

export const testNode = suite('Overkill CLI ordering', [
    test('parses run order and seed flags', async function (scope: TestScope) {
        const result = await runCommandLine([
            'run',
            '--order',
            'lexical',
            '--seed',
            '123',
            'source/a.test.ts'
        ], passingResult());
        const [ commandLineRequest ] = result.runRequests;

        scope.assert.deepEqual(result.exitCodes, [ 0 ]);
        scope.require.defined(commandLineRequest);
        scope.assert.equal(commandLineRequest.runRequest.order, 'lexical');
        scope.assert.deepEqual(commandLineRequest.runRequest.seed, { value: 123n });

        return scope.assert.collect();
    }),
    test('parses list order and seed flags', async function (scope: TestScope) {
        const result = await runCommandLine(
            [ 'list', '--order=seeded', '--seed=456', 'source/a.test.ts' ],
            passingResult()
        );
        const [ commandLineRequest ] = result.listRequests;

        scope.assert.deepEqual(result.exitCodes, [ 0 ]);
        scope.require.defined(commandLineRequest);
        scope.assert.equal(commandLineRequest.listRequest.order, 'seeded');
        scope.assert.deepEqual(commandLineRequest.listRequest.seed, { value: 456n });

        return scope.assert.collect();
    }),
    test('rejects plan order from the CLI', async function (scope) {
        const result = await runCommandLine([ 'run', '--order', 'plan', 'source/a.test.ts' ], passingResult());

        scope.assert.deepEqual(result.exitCodes, [ 3 ]);
        scope.assert.equal(result.runRequests.length, 0);
        scope.assert.equal(
            stripVTControlCharacters(result.stderr),
            argumentErrorText(
                'run',
                '--order plan source/a.test.ts',
                "Invalid value 'plan'. Expected one of: 'seeded', 'lexical'"
            )
        );

        return scope.assert.collect();
    }),
    test('rejects invalid seed flags', async function (scope) {
        const result = await runCommandLine([ 'run', '--seed', '-1', 'source/a.test.ts' ], passingResult());

        scope.assert.deepEqual(result.exitCodes, [ 3 ]);
        scope.assert.equal(result.runRequests.length, 0);
        scope.assert.equal(
            stripVTControlCharacters(result.stderr),
            argumentErrorText('run', '--seed -1 source/a.test.ts', 'Run seed must be a nonnegative base-10 integer: -1')
        );

        return scope.assert.collect();
    })
]);
