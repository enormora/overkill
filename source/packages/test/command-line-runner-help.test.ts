import { suite, test } from '@overkill-dev/test';

import { passingResult, runCommandLine } from '../../test-support/command-line-test-driver.ts';
import { helpHeadline } from '../../test-support/command-line-output.ts';

export const testNode = suite({
    title: 'Overkill CLI help',

    children: [
        test({
            title: 'prints help without running tests',

            async body(
                scope
            ) {
                const result = await runCommandLine([ '--help' ], passingResult());

                scope.assert.deepEqual(result.exitCodes, [ 0 ]);
                scope.assert.equal(result.runRequests.length, 0);
                scope.assert.equal(result.stderr, '');
                scope.assert.equal(helpHeadline(result.stdout), 'overkill <subcommand>');

                return scope.assert.collect();
            }
        }),
        test({
            title: 'benchmark help does not load the runner',

            async body(
                scope
            ) {
                const helpArguments = [
                    { args: [ '--help' ], headline: 'overkill <subcommand>' },
                    { args: [ 'bench' ], headline: 'overkill bench <subcommand>' },
                    { args: [ 'bench', '--help' ], headline: 'overkill bench <subcommand>' },
                    { args: [ 'bench', 'run', '--help' ], headline: 'overkill bench run' },
                    { args: [ 'bench', 'list', '--help' ], headline: 'overkill bench list' },
                    { args: [ 'bench', 'baseline' ], headline: 'overkill bench baseline <subcommand>' },
                    { args: [ 'bench', 'baseline', '--help' ], headline: 'overkill bench baseline <subcommand>' },
                    { args: [ 'bench', 'baseline', 'update', '--help' ], headline: 'overkill bench baseline update' }
                ];

                for (const { args, headline } of helpArguments) {
                    const result = await runCommandLine(args, passingResult());

                    scope.assert.equal(result.exitCode, 0);
                    scope.assert.deepEqual(result.exitCodes, [ 0 ]);
                    scope.assert.equal(result.runnerLoadCount, 0);
                    scope.assert.equal(result.stderr, '');
                    scope.assert.equal(helpHeadline(result.stdout), headline);
                }

                return scope.assert.collect();
            }
        })
    ]
});
