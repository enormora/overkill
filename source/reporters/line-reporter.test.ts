import { suite, test, doubleUsage, testDouble, type TestDouble } from '@overkill-dev/test';

import figures from 'figures';
import colors from 'yoctocolors';

import { defaultSerializationBudget } from '../compare/serialized-value-shape.ts';
import { serializeValueWithBudget } from '../compare/serialized-value.ts';
import { resolveRootTestAnnotations } from '../test-backbone/test-data.ts';
import type { RealTimeReporter } from '../engine/reporter.ts';
import { defaultFailureArtifactPolicy } from '../packages/engine/engine.entry-point.ts';
import { createLineReporter, type LineReporterDependencies } from './line-reporter.ts';

type LogFunction = (...values: readonly unknown[]) => void;
type Log = TestDouble<LogFunction>;

function lineReporterWithLog(log: Log): RealTimeReporter {
    const fakeDependencies: LineReporterDependencies = {
        columns: 80,
        formatOptions: { color: false, wrap: true },
        interactive: false,
        showPassing: true,
        stdoutConsole: { log },
        verbose: false
    };

    return createLineReporter(fakeDependencies)({
        failureArtifacts: defaultFailureArtifactPolicy,
        relativizeLocationPath(location) {
            return location.file;
        }
    });
}

const errorSymbol = colors.red(figures.cross);
const infoSymbol = colors.cyan(figures.info);
const successSymbol = colors.green(figures.tick);
const failingCaseId = { file: null, title: 'fails', params: null, suite: [] };
const passingCaseId = { file: null, title: 'passes', params: null, suite: [] };
const skippedCaseId = { file: null, title: 'skips', params: null, suite: [] };
const inconclusiveCaseId = { file: null, title: 'inconclusive', params: null, suite: [] };
const definitionLocation = { kind: 'unknown' as const };
const knownDefinitionLocation = {
    column: 4,
    file: 'source/fails.test.ts',
    kind: 'known' as const,
    line: 8
};

const rootAnnotations = resolveRootTestAnnotations({});

function suitePathFromTitles(
    titles: readonly string[]
): readonly { readonly definitionLocations: readonly [typeof definitionLocation]; readonly title: string; }[] {
    return titles.map(function toSuitePathEntry(title) {
        return { definitionLocations: [ definitionLocation ], title };
    });
}

async function reportNestedSuiteRun(reporter: RealTimeReporter): Promise<void> {
    const params = JSON.stringify(serializeValueWithBudget({ value: 1 }, defaultSerializationBudget));
    const rowCaseId = { file: null, title: 'row 1', params, suite: [ 'rows' ] };

    await reporter.onEvent({ kind: 'suite-start', suitePath: suitePathFromTitles([ 'rows' ]) });
    await reporter.onEvent({
        property: null,
        benchmark: null,
        completion: 'final',
        attempt: 0,
        case: rowCaseId,
        workId: { familyVariant: null, case: rowCaseId, runtimes: [], workload: null },
        definitionLocations: [ definitionLocation ],
        artifacts: [],
        kind: 'test-end',
        outcome: { kind: 'pass' },
        suitePath: suitePathFromTitles(rowCaseId.suite),
        verdict: 'pass',
        durationMicroseconds: 7000
    });
    await reporter.onEvent({ kind: 'suite-end', suitePath: suitePathFromTitles([ 'rows' ]) });
    await reporter.onEvent({
        property: null,
        benchmark: null,
        completion: 'final',
        attempt: 0,
        case: passingCaseId,
        workId: { familyVariant: null, case: passingCaseId, runtimes: [], workload: null },
        definitionLocations: [ definitionLocation ],
        artifacts: [],
        kind: 'test-end',
        outcome: { kind: 'pass' },
        suitePath: suitePathFromTitles(passingCaseId.suite),
        verdict: 'pass',
        durationMicroseconds: 2000
    });
}

export const testNode = suite('Line reporter', [
    test('reports the start event', async function (scope) {
        const log = testDouble<LogFunction>();
        const reporter = lineReporterWithLog(log);

        await reporter.onEvent({
            facts: {},
            kind: 'run-start',
            root: {
                annotations: rootAnnotations,
                title: 'file:///source/reporters/line-reporter.test.ts'
            },
            startedAt: '2026-07-15T00:00:00.000Z'
        });

        scope.assert(doubleUsage.callCount, log, 1);
        scope.assert(doubleUsage.nthCallWithExactly, log, 0, [
            infoSymbol,
            'Test run started: file:///source/reporters/line-reporter.test.ts'
        ]);

        return scope.assert.collect();
    }),
    test('includes order and seed in the start event', async function (scope) {
        const log = testDouble<LogFunction>();
        const reporter = lineReporterWithLog(log);

        await reporter.onEvent({
            facts: {
                execution: { order: 'seeded' },
                reproducibility: { seed: '123' }
            },
            kind: 'run-start',
            root: {
                annotations: rootAnnotations,
                title: 'root'
            },
            startedAt: '2026-07-15T00:00:00.000Z'
        });

        scope.assert(doubleUsage.nthCallWithExactly, log, 0, [
            infoSymbol,
            'Test run started: root (order=seeded seed=123)'
        ]);

        return scope.assert.collect();
    }),
    test(
        'prints concise assertion failure progress for a failed test-end event',
        async function (scope) {
            const log = testDouble<LogFunction>();
            const reporter = lineReporterWithLog(log);

            await reporter.onEvent({
                property: null,
                benchmark: null,
                completion: 'final',
                attempt: 0,
                case: failingCaseId,
                workId: { familyVariant: null, case: failingCaseId, runtimes: [], workload: null },
                definitionLocations: [ knownDefinitionLocation ],
                artifacts: [],
                kind: 'test-end',
                outcome: {
                    failures: [
                        {
                            checks: [
                                {
                                    actual: { kind: 'number', value: 1 },
                                    diff: {
                                        actual: { kind: 'number', value: 1 },
                                        expected: { kind: 'number', value: 2 },
                                        kind: 'value'
                                    },
                                    expected: { kind: 'number', value: 2 },
                                    id: '1',
                                    kind: 'leaf',
                                    path: [],
                                    source: 'assert',
                                    sourceLocations: [ { ...knownDefinitionLocation, line: 19 } ],
                                    summary: 'numbers differ'
                                }
                            ],
                            kind: 'assertion'
                        }
                    ],
                    kind: 'fail'
                },
                suitePath: suitePathFromTitles(failingCaseId.suite),
                verdict: 'fail',
                durationMicroseconds: 12_000
            });

            scope.assert(doubleUsage.callCount, log, 3);
            scope.assert(doubleUsage.nthCallWithExactly, log, 0, [ errorSymbol, 'fails (12 ms)' ]);
            scope.assert(doubleUsage.nthCallWithExactly, log, 1, [ '  source/fails.test.ts:19:4' ]);
            scope.assert(doubleUsage.nthCallWithExactly, log, 2, [ '  numbers differ' ]);

            return scope.assert.collect();
        }
    ),
    test('prints unicode string mismatch summaries', async function (scope) {
        const log = testDouble<LogFunction>();
        const reporter = lineReporterWithLog(log);
        const [ composedName, decomposedName ] = [ 'Ad\u{00E4}le', 'Ada\u{0308}le' ];

        await reporter.onEvent({
            property: null,
            benchmark: null,
            completion: 'final',
            attempt: 0,
            case: failingCaseId,
            workId: { familyVariant: null, case: failingCaseId, runtimes: [], workload: null },
            definitionLocations: [ definitionLocation ],
            artifacts: [],
            kind: 'test-end',
            outcome: {
                failures: [
                    {
                        checks: [
                            {
                                actual: { kind: 'string', truncation: null, value: decomposedName },
                                diff: {
                                    actual: decomposedName,
                                    expected: composedName,
                                    hunks: [
                                        {
                                            actualStart: 1,
                                            added: [ decomposedName ],
                                            expectedStart: 1,
                                            removed: [ composedName ]
                                        }
                                    ],
                                    kind: 'string'
                                },
                                expected: { kind: 'string', truncation: null, value: composedName },
                                id: '1',
                                kind: 'leaf',
                                path: [ { key: { kind: 'string', value: 'name' }, kind: 'property' } ],
                                source: 'assert',
                                sourceLocations: [ {
                                    column: 5,
                                    file: 'source/users.test.ts',
                                    kind: 'known' as const,
                                    line: 10
                                } ],
                                summary: 'names differ'
                            }
                        ],
                        kind: 'assertion'
                    }
                ],
                kind: 'fail'
            },
            suitePath: suitePathFromTitles(failingCaseId.suite),
            verdict: 'fail',
            durationMicroseconds: 12_000
        });

        scope.assert(doubleUsage.nthCallWithExactly, log, 0, [ errorSymbol, 'fails (12 ms)' ]);
        scope.assert(doubleUsage.nthCallWithExactly, log, 1, [ '  source/users.test.ts:10:5' ]);
        scope.assert(doubleUsage.nthCallWithExactly, log, 2, [ '  names differ' ]);

        return scope.assert.collect();
    }),
    test('prints body error summaries', async function (scope) {
        const log = testDouble<LogFunction>();
        const reporter = lineReporterWithLog(log);

        await reporter.onEvent({
            property: null,
            benchmark: null,
            completion: 'final',
            attempt: 0,
            case: failingCaseId,
            workId: { familyVariant: null, case: failingCaseId, runtimes: [], workload: null },
            definitionLocations: [ definitionLocation ],
            artifacts: [],
            kind: 'test-end',
            outcome: {
                failures: [
                    {
                        error: {
                            message: 'boom',
                            name: 'Error',
                            stack: 'Error: boom\n    at source/users.test.ts:10:5',
                            thrown: new Error('boom')
                        },
                        kind: 'body-error'
                    }
                ],
                kind: 'fail'
            },
            suitePath: suitePathFromTitles(failingCaseId.suite),
            verdict: 'fail',
            durationMicroseconds: 12_000
        });

        scope.assert(doubleUsage.nthCallWithExactly, log, 0, [ errorSymbol, 'fails (12 ms)' ]);
        scope.assert(doubleUsage.nthCallWithExactly, log, 1, [ '  boom' ]);

        return scope.assert.collect();
    }),
    test('prints test-contract summaries', async function (scope) {
        const log = testDouble<LogFunction>();
        const reporter = lineReporterWithLog(log);

        await reporter.onEvent({
            property: null,
            benchmark: null,
            completion: 'final',
            attempt: 0,
            case: failingCaseId,
            workId: { familyVariant: null, case: failingCaseId, runtimes: [], workload: null },
            definitionLocations: [ definitionLocation ],
            artifacts: [],
            kind: 'test-end',
            outcome: {
                failures: [
                    {
                        actual: 0,
                        code: 'no-assertions',
                        expected: 'at least one assertion',
                        kind: 'test-contract',
                        summary: 'Expected at least one assertion.'
                    }
                ],
                kind: 'fail'
            },
            suitePath: suitePathFromTitles(failingCaseId.suite),
            verdict: 'fail',
            durationMicroseconds: 12_000
        });

        scope.assert(doubleUsage.nthCallWithExactly, log, 0, [ errorSymbol, 'fails (12 ms)' ]);
        scope.assert(doubleUsage.nthCallWithExactly, log, 1, [ '  Expected at least one assertion.' ]);

        return scope.assert.collect();
    }),
    test('prints object identity summaries', async function (scope) {
        const log = testDouble<LogFunction>();
        const reporter = lineReporterWithLog(log);

        await reporter.onEvent({
            property: null,
            benchmark: null,
            completion: 'final',
            attempt: 0,
            case: failingCaseId,
            workId: { familyVariant: null, case: failingCaseId, runtimes: [], workload: null },
            definitionLocations: [ definitionLocation ],
            artifacts: [],
            kind: 'test-end',
            outcome: {
                failures: [
                    {
                        checks: [
                            {
                                actual: {
                                    constructorName: 'Object',
                                    entries: [],
                                    kind: 'object',
                                    truncation: null
                                },
                                diff: {
                                    kind: 'object',
                                    operations: [
                                        {
                                            from: { kind: 'string', truncation: null, value: 'Ada' },
                                            operation: 'replace',
                                            path: [ {
                                                key: { kind: 'string', value: 'name' },
                                                kind: 'property'
                                            } ],
                                            to: { kind: 'string', truncation: null, value: 'Grace' }
                                        }
                                    ]
                                },
                                expected: {
                                    constructorName: 'Object',
                                    entries: [],
                                    kind: 'object',
                                    truncation: null
                                },
                                id: '1',
                                kind: 'leaf',
                                path: [],
                                source: 'assert',
                                sourceLocations: [ definitionLocation ],
                                summary: 'objects differ'
                            }
                        ],
                        kind: 'assertion'
                    }
                ],
                kind: 'fail'
            },
            suitePath: suitePathFromTitles(failingCaseId.suite),
            verdict: 'fail',
            durationMicroseconds: 12_000
        });

        scope.assert(doubleUsage.nthCallWithExactly, log, 0, [ errorSymbol, 'fails (12 ms)' ]);
        scope.assert(doubleUsage.nthCallWithExactly, log, 1, [ '  objects differ' ]);

        return scope.assert.collect();
    }),
    test('prints a passed test-end event', async function (scope) {
        const log = testDouble<LogFunction>();
        const reporter = lineReporterWithLog(log);

        await reporter.onEvent({
            property: null,
            benchmark: null,
            completion: 'final',
            attempt: 0,
            case: passingCaseId,
            workId: { familyVariant: null, case: passingCaseId, runtimes: [], workload: null },
            definitionLocations: [ definitionLocation ],
            artifacts: [],
            kind: 'test-end',
            outcome: { kind: 'pass' },
            suitePath: suitePathFromTitles(passingCaseId.suite),
            verdict: 'pass',
            durationMicroseconds: 3000
        });

        scope.assert(doubleUsage.callCount, log, 1);
        scope.assert(doubleUsage.nthCallWithExactly, log, 0, [ successSymbol, 'passes (3 ms)' ]);

        return scope.assert.collect();
    }),
    test('prints neutral test-end events with outcome reasons', async function (scope) {
        const log = testDouble<LogFunction>();
        const reporter = lineReporterWithLog(log);

        await reporter.onEvent({
            property: null,
            benchmark: null,
            completion: 'final',
            attempt: 0,
            case: skippedCaseId,
            workId: { familyVariant: null, case: skippedCaseId, runtimes: [], workload: null },
            definitionLocations: [ definitionLocation ],
            artifacts: [],
            kind: 'test-end',
            outcome: { kind: 'skip', reason: 'not supported' },
            suitePath: suitePathFromTitles(skippedCaseId.suite),
            verdict: 'skip',
            durationMicroseconds: 4000
        });
        await reporter.onEvent({
            property: null,
            benchmark: null,
            completion: 'final',
            attempt: 1,
            case: inconclusiveCaseId,
            workId: { familyVariant: null, case: inconclusiveCaseId, runtimes: [], workload: null },
            definitionLocations: [ definitionLocation ],
            artifacts: [],
            kind: 'test-end',
            outcome: { kind: 'inconclusive', reason: 'missing signal' },
            suitePath: suitePathFromTitles(inconclusiveCaseId.suite),
            verdict: 'inconclusive',
            durationMicroseconds: 5000
        });

        scope.assert(doubleUsage.callCount, log, 2);
        scope.assert(doubleUsage.nthCallWithExactly, log, 0, [ infoSymbol, 'skips: not supported (4 ms)' ]);
        scope.assert(doubleUsage.nthCallWithExactly, log, 1, [
            infoSymbol,
            'inconclusive: missing signal (5 ms) [2 attempts]'
        ]);

        return scope.assert.collect();
    }),
    test('prints row titles without parameters for passing table rows', async function (scope) {
        const log = testDouble<LogFunction>();
        const reporter = lineReporterWithLog(log);

        await reportNestedSuiteRun(reporter);

        scope.assert(doubleUsage.callCount, log, 2);
        scope.assert(doubleUsage.nthCallWithExactly, log, 0, [
            successSymbol,
            '[rows] row 1 (7 ms)'
        ]);
        scope.assert(doubleUsage.nthCallWithExactly, log, 1, [ successSymbol, 'passes (2 ms)' ]);

        return scope.assert.collect();
    })
]);
