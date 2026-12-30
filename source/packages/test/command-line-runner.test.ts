import { stripVTControlCharacters } from 'node:util';
import { suite, test, type TestScope } from '@overkill-dev/test';

import { passingResult, runCommandLine, testExitCodes } from '../../test-support/command-line-test-driver.ts';
import { argumentErrorText } from '../../test-support/command-line-output.ts';

export const testNode = suite({
    title: 'Overkill CLI',

    children: [
        test({
            title: 'parses explicit run paths',

            async body(scope) {
                const result = await runCommandLine(
                    [ 'run', 'source/a.test.ts', 'source/b.test.ts' ],
                    passingResult()
                );

                scope.assert.deepEqual(result.exitCodes, [ 0 ]);
                scope.assert.equal(result.stderr, '');
                scope.assert.equal(result.stdout, '');
                scope.assert.deepEqual(result.runRequests, [
                    {
                        configPath: null,
                        cwd: '/project',
                        runRequest: {
                            baselineUpdateMode: 'none',
                            capabilityRestrictions: { mode: 'enabled' },
                            capture: 'buffered',
                            coverage: false,
                            record: false,
                            recordForMerge: false,
                            lastFailed: false,
                            debug: {
                                mode: 'off',
                                selectors: []
                            },
                            diagnosticVolume: 'bounded',
                            execution: { mode: 'profile-default' },
                            measureProcessUsage: null,
                            order: 'seeded',
                            paths: [ 'source/a.test.ts', 'source/b.test.ts' ],
                            profile: 'microtest',
                            processBudgetOverrides: null,
                            processUsageSamplingIntervalMilliseconds: null,
                            seed: { value: null },
                            selection: { kind: 'all' },
                            shard: { index: 1, total: 1 },
                            timingCollection: 'profile-default',
                            verbose: false,
                            workers: null
                        }
                    }
                ]);

                return scope.assert.collect();
            }
        }),
        test({
            title: 'parses explicit list paths',

            async body(scope) {
                const result = await runCommandLine(
                    [
                        '--config',
                        'overkill.config.ts',
                        'list',
                        '--profile=backend-http',
                        '--with-locations',
                        '--with-orphans',
                        'source/a.test.ts',
                        'source/b.test.ts'
                    ],
                    passingResult()
                );

                scope.assert.deepEqual(result.exitCodes, [ 0 ]);
                scope.assert.deepEqual(result.runRequests, []);
                scope.assert.deepEqual(result.listRequests, [
                    {
                        configPath: 'overkill.config.ts',
                        cwd: '/project',
                        listRequest: {
                            lastFailed: false,
                            order: 'seeded',
                            paths: [ 'source/a.test.ts', 'source/b.test.ts' ],
                            profile: 'backend-http',
                            seed: { value: null },
                            selection: { kind: 'all' },
                            shard: { index: 1, total: 1 },
                            withLocations: true,
                            withOrphans: true
                        }
                    }
                ]);

                return scope.assert.collect();
            }
        }),
        test({
            title: 'writes list stdout lines',

            async body(scope) {
                const result = await runCommandLine([ 'list', 'source/a.test.ts' ], {
                    exitCode: 0,
                    fallbackDiagnostics: [],
                    runResult: null,
                    stdoutLines: [ 'source/a.test.ts', '  suite', '    passes' ]
                });

                scope.assert.deepEqual(result.exitCodes, [ 0 ]);
                scope.assert.equal(result.stdout, 'source/a.test.ts\n  suite\n    passes\n');
                scope.assert.equal(result.stderr, '');

                return scope.assert.collect();
            }
        }),
        test({
            title: 'maps unsupported list flags to argument errors',

            async body(
                scope
            ) {
                const result = await runCommandLine(
                    [ 'list', '--resource-budget', 'activeResourceCount=8', 'source/a.test.ts' ],
                    passingResult()
                );

                scope.assert.deepEqual(result.exitCodes, [ 3 ]);
                scope.assert.equal(result.listRequests.length, 0);
                scope.assert.equal(result.stdout, '');
                scope.assert.equal(
                    stripVTControlCharacters(result.stderr),
                    argumentErrorText(
                        'list',
                        '--resource-budget activeResourceCount=8 source/a.test.ts',
                        'Unknown arguments'
                    )
                );

                return scope.assert.collect();
            }
        }),
        test({
            title: 'parses config and profile flags',

            async body(
                scope: TestScope
            ) {
                const result = await runCommandLine(
                    [ '--config', 'overkill.config.ts', 'run', '--profile=backend-http', 'source/a.test.ts' ],
                    passingResult()
                );
                const [ commandLineRequest ] = result.runRequests;

                scope.require.defined(commandLineRequest);
                scope.assert.equal(commandLineRequest.configPath, 'overkill.config.ts');
                scope.assert.equal(commandLineRequest.runRequest.profile, 'backend-http');
                scope.assert.deepEqual(commandLineRequest.runRequest.paths, [ 'source/a.test.ts' ]);

                return scope.assert.collect();
            }
        }),
        test({
            title: 'rejects malformed config arguments before runner loading',

            async body(
                scope
            ) {
                for (const verb of [ 'run', 'list' ]) {
                    for (
                        const { configArguments, reason } of [
                            { configArguments: [ '--config' ], reason: 'Expected to get a value, found a flag' },
                            {
                                configArguments: [ '--config', 'first.config.ts', '--config', 'second.config.ts' ],
                                reason: '--config may only be provided once.'
                            }
                        ]
                    ) {
                        const result = await runCommandLine([ verb, ...configArguments ], passingResult());

                        scope.assert.equal(result.exitCode, 3);
                        scope.assert.deepEqual(result.exitCodes, [ 3 ]);
                        scope.assert.equal(result.runnerLoadCount, 0);
                        scope.assert.equal(result.stdout, '');
                        scope.assert.equal(
                            stripVTControlCharacters(result.stderr),
                            argumentErrorText(verb, configArguments.join(' '), reason)
                        );
                    }
                }

                return scope.assert.collect();
            }
        }),
        test({
            title: 'rejects process usage flags before loading the runner',

            async body(
                scope
            ) {
                for (const verb of [ 'run', 'list' ]) {
                    for (
                        const flagArguments of [
                            [ '--measure-resource-usage' ],
                            [ '--resource-budget', 'activeResourceCount=8' ],
                            [ '--resource-budget=residentSetBytes=200' ]
                        ] as const
                    ) {
                        const result = await runCommandLine([ verb, ...flagArguments ], passingResult());

                        scope.assert.deepEqual(result.exitCodes, [ 3 ]);
                        scope.assert.equal(result.runnerLoadCount, 0);
                        scope.assert.deepEqual(
                            { run: result.runRequests, list: result.listRequests },
                            { run: [], list: [] }
                        );
                        scope.assert.equal(result.stdout, '');
                        scope.assert.equal(
                            stripVTControlCharacters(result.stderr),
                            argumentErrorText(verb, flagArguments.join(' '), 'Unknown arguments')
                        );
                    }
                }

                return scope.assert.collect();
            }
        }),
        test({
            title: 'preserves path operands after delimiter',

            async body(
                scope: TestScope
            ) {
                const result = await runCommandLine([ 'run', '--', '--seed' ], passingResult());
                const [ commandLineRequest ] = result.runRequests;

                scope.require.defined(commandLineRequest);
                scope.assert.deepEqual(commandLineRequest.runRequest.paths, [ '--seed' ]);

                return scope.assert.collect();
            }
        }),
        test({
            title: 'writes fallback diagnostics and applies run exit code',

            async body(scope) {
                const result = await runCommandLine([ 'run', 'source/a.test.ts' ], {
                    exitCode: testExitCodes.runnerError,
                    fallbackDiagnostics: [ 'Overkill runner error: A', 'Overkill runner error: B' ],
                    runResult: null,
                    stdoutLines: []
                });

                scope.assert.deepEqual(result.exitCodes, [ 2 ]);
                scope.assert.equal(
                    result.stderr,
                    'Overkill runner error: A\nOverkill runner error: B\n'
                );

                return scope.assert.collect();
            }
        }),
        test({
            title: 'parses run selectors',

            async body(
                scope: TestScope
            ) {
                const result = await runCommandLine(
                    [
                        'run',
                        '--filter',
                        'tag=fast !tag=flaky',
                        '--title',
                        'Login',
                        '--file',
                        'source/auth.test.ts'
                    ],
                    passingResult()
                );
                const [ commandLineRequest ] = result.runRequests;

                scope.assert.deepEqual(result.exitCodes, [ 0 ]);
                scope.require.defined(commandLineRequest);
                scope.assert.deepEqual(commandLineRequest.runRequest.selection, {
                    filter: {
                        filters: [
                            {
                                filters: [
                                    { field: 'tag', kind: 'equals', value: 'fast' },
                                    {
                                        filter: { field: 'tag', kind: 'equals', value: 'flaky' },
                                        kind: 'not'
                                    }
                                ],
                                kind: 'all'
                            },
                            { field: 'title', kind: 'contains', value: 'Login' },
                            { field: 'file', kind: 'equals', value: 'source/auth.test.ts' }
                        ],
                        kind: 'all'
                    },
                    kind: 'filter'
                });

                return scope.assert.collect();
            }
        }),
        test({
            title: 'parses list selectors',

            async body(
                scope: TestScope
            ) {
                const result = await runCommandLine(
                    [ 'list', '--filter', 'tag=fast | tag=slow', '--title', 'Login' ],
                    passingResult()
                );
                const [ commandLineRequest ] = result.listRequests;

                scope.assert.deepEqual(result.exitCodes, [ 0 ]);
                scope.require.defined(commandLineRequest);
                scope.assert.deepEqual(commandLineRequest.listRequest.selection, {
                    filter: {
                        filters: [
                            {
                                filters: [
                                    { field: 'tag', kind: 'equals', value: 'fast' },
                                    { field: 'tag', kind: 'equals', value: 'slow' }
                                ],
                                kind: 'any'
                            },
                            { field: 'title', kind: 'contains', value: 'Login' }
                        ],
                        kind: 'all'
                    },
                    kind: 'filter'
                });

                return scope.assert.collect();
            }
        }),
        test({
            title: 'rejects malformed run filters',

            async body(
                scope
            ) {
                const result = await runCommandLine(
                    [ 'run', '--filter', 'kind=microtest' ],
                    passingResult()
                );

                scope.assert.deepEqual(result.exitCodes, [ 3 ]);
                scope.assert.equal(result.runRequests.length, 0);
                scope.assert.equal(result.stdout, '');
                scope.assert.equal(
                    stripVTControlCharacters(result.stderr),
                    argumentErrorText(
                        'run',
                        '--filter kind=microtest',
                        'Unknown run filter dimension: kind At column 15.'
                    )
                );

                return scope.assert.collect();
            }
        })
    ]
});
