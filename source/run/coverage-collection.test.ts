import path from 'node:path';
import { table, type TestScope, suite, test, testDouble } from '@overkill-dev/test';

import { createDeterministicClock } from '@enormora/clock';

import { exchangedAttachment } from '../test-support/attachment-exchange.ts';
import { runResultFactory } from '../test-support/run-result-factory.ts';
import {
    coverageCollectionFixture,
    coverageCollectionRequest as request,
    coverageCollectionReport
} from '../test-support/coverage-collection-fixture.ts';
import { createRunTimingMeasurement } from './run-timing-collection.ts';
import { createCoverageCollection } from './coverage-collection.ts';

export const testNode = suite('coverage collection lifecycle', [
    table({
        title: 'accepts covered thresholds for empty reports',
        cases: [ false, true ],
        caseTitle: String,
        async test(scope) {
            const empty = scope.parameters;

            const fixture = coverageCollectionFixture([], undefined);
            const metric = { covered: 0, total: 0 };
            const report = empty
                ? { ...coverageCollectionReport, summary: { lines: metric, functions: metric, branches: metric } }
                : coverageCollectionReport;
            const session = await createCoverageCollection({
                ...request,
                coverage: { ...request.coverage, thresholds: { lines: 50, functions: 50, branches: 50 } }
            }, {
                ...fixture.runtime,
                async report() {
                    return report;
                }
            });
            const result = await session.finalize(
                runResultFactory.build({ summary: { planned: 1, passed: 1 } }),
                true
            );
            scope.assert.equal(result.status, 'passed');
            scope.assert.deepEqual(result.runnerErrors, []);
            scope.assert.equal(result.artifacts.length, 1);
            return scope.assert.collect();
        }
    }),
    test(
        'reports non-error failures without inventing a native error message',
        async function (scope) {
            const fixture = coverageCollectionFixture([], undefined);
            const session = await createCoverageCollection(request, {
                ...fixture.runtime,
                async report() {
                    return testDouble.throws(42)();
                }
            });
            const result = await session.finalize(runResultFactory.build(), true);
            scope.assert.equal(result.status, 'failed');
            scope.assert.equal(result.runnerErrors[0]?.message, 'Coverage failed.');
            scope.assert.partialDeepEqual(result.runnerErrors[0]?.cause, {
                error: 42,
                kind: 'coverage-operation',
                phase: 'report'
            });
            return scope.assert.collect();
        }
    ),
    test('records coverage timing spans through the supplied clock', async function (scope) {
        const fixture = coverageCollectionFixture([], undefined);
        const timing = createRunTimingMeasurement(createDeterministicClock({ initialUnixEpochMicroseconds: 0n }));
        const session = await createCoverageCollection({ ...request, timing }, fixture.runtime);
        await session.start();
        await session.finalize(runResultFactory.build(), true);
        scope.assert.deepEqual(
            timing.report().spans.map(function (span) {
                return span.kind;
            }),
            [ 'coverage.start', 'coverage.collect', 'coverage.report' ]
        );
        return scope.assert.collect();
    }),
    test('keeps run artifact sequences independent of case artifacts', async function (scope) {
        const fixture = coverageCollectionFixture([], undefined);
        const session = await createCoverageCollection(request, fixture.runtime);
        const id = { file: 'case.ts', params: null, suite: [], title: 'case' };
        const artifact = {
            ...exchangedAttachment,
            id: {
                ...exchangedAttachment.id,
                sequence: 42,
                attempt: { index: 0 },
                scope: { kind: 'case' as const, case: id, activeCases: [ id ], confidence: 'active-case' as const }
            }
        };
        const result = await session.finalize(runResultFactory.build({ artifacts: [ artifact ] }), true);
        scope.assert.equal(result.artifacts[1]?.id.sequence, 0);
        scope.assert.equal(result.artifacts[0], artifact);
        return scope.assert.collect();
    }),

    test(
        'starts once and restores the previous coverage environment after collection',
        async function (scope) {
            const fixture = coverageCollectionFixture([], 'previous');
            const session = await createCoverageCollection(request, fixture.runtime);
            await session.start();
            await session.start();
            scope.assert.equal(fixture.environment.NODE_V8_COVERAGE, request.paths.rawDataDirectory);
            await session.finalize(runResultFactory.build(), true);
            await session.dispose();
            scope.assert.deepEqual(fixture.commands, [
                'paths',
                'connect',
                'enable',
                'start',
                'take',
                'write',
                'stop',
                'disable',
                'disconnect',
                'report'
            ]);
            scope.assert.deepEqual(
                { directory: fixture.environment.NODE_V8_COVERAGE, writes: fixture.writes },
                { directory: 'previous', writes: [ { result: [], timestamp: 1 } ] }
            );
            return scope.assert.collect();
        }
    ),
    test('appends relative coverage evidence after existing run artifacts', async function (scope) {
        const fixture = coverageCollectionFixture([], undefined);
        const session = await createCoverageCollection(request, fixture.runtime);
        await session.start();
        const result = await session.finalize(runResultFactory.build({ artifacts: [ exchangedAttachment ] }), true);
        scope.assert.deepEqual(result.artifacts, [ exchangedAttachment, {
            id: {
                familyVariant: null,
                attempt: null,
                runtimes: [],
                scope: { kind: 'run' },
                sequence: 2,
                subtype: 'coverage',
                workload: null
            },
            source: 'v8-native',
            payload: {
                completeness: 'complete',
                directory: 'coverage',
                kind: 'coverage',
                rawDataDirectory: 'coverage/raw',
                reports: [ { format: 'lcov', path: 'coverage/lcov.info' } ],
                summary: coverageCollectionReport.summary
            }
        } ]);
        scope.assert.false(Object.hasOwn(fixture.environment, 'NODE_V8_COVERAGE'));
        return scope.assert.collect();
    }),
    test('resolves loaded-source exclusions against the covered project', async function (scope: TestScope) {
        const fixture = coverageCollectionFixture([], undefined);
        const relativeTest = 'nested/second.test.ts';
        const session = await createCoverageCollection({
            ...request,
            testFiles: [ ...request.testFiles, relativeTest ],
            coverage: { ...request.coverage, sources: { mode: 'loaded', exclude: [ '**/*.test.ts' ] } }
        }, fixture.runtime);
        await session.finalize(runResultFactory.build(), true);
        const report = fixture.reports[0];
        scope.require.defined(report);
        scope.assert.deepEqual(report.sourceScope, {
            mode: 'loaded',
            exclude: [ '**/*.test.ts' ],
            excludedFiles: new Set([ ...request.testFiles, path.resolve(request.paths.projectRoot, relativeTest) ])
        });
        scope.assert.deepEqual(report.outputs, request.coverage.outputs);
        return scope.assert.collect();
    }),
    test('supplies all-source inclusion patterns', async function (scope: TestScope) {
        const fixture = coverageCollectionFixture([], undefined);
        const session = await createCoverageCollection({
            ...request,
            coverage: { ...request.coverage, sources: { mode: 'all', include: [ 'source/**/*.ts' ], exclude: [] } }
        }, fixture.runtime);
        await session.finalize(runResultFactory.build(), true);
        const report = fixture.reports[0];
        scope.require.defined(report);
        scope.assert.deepEqual(report.sourceScope, {
            mode: 'all',
            include: [ 'source/**/*.ts' ],
            exclude: [],
            excludedFiles: new Set(request.testFiles)
        });
        return scope.assert.collect();
    }),
    test('leaves the caller result intact after incomplete execution', async function (scope) {
        const fixture = coverageCollectionFixture([], undefined);
        const session = await createCoverageCollection(request, fixture.runtime);
        await session.start();
        const expected = runResultFactory.build();
        scope.assert.equal(await session.finalize(expected, false), expected);
        scope.assert.deepEqual(fixture.reports, []);
        scope.assert.false(Object.hasOwn(fixture.environment, 'NODE_V8_COVERAGE'));
        return scope.assert.collect();
    }),
    test('publishes separately captured native data even when execution is interrupted', async function (scope) {
        const destinations: string[] = [];
        const fixture = coverageCollectionFixture([], undefined);
        const session = await createCoverageCollection(
            { ...request, processModel: 'supervised-process' },
            {
                ...fixture.runtime,
                nativeCapture: {
                    directory: '/scratch/raw',
                    async publish(destination) {
                        destinations.push(destination);
                    }
                }
            }
        );
        await session.finalize(runResultFactory.build(), false);
        scope.assert.deepEqual(destinations, [ request.paths.rawDataDirectory ]);
        return scope.assert.collect();
    }),
    test('configures child coverage without starting a local profiler', async function (scope: TestScope) {
        const fixture = coverageCollectionFixture([], 'previous');
        const session = await createCoverageCollection(
            { ...request, processModel: 'supervised-process' },
            fixture.runtime
        );
        await session.start();
        await session.finalize(runResultFactory.build(), true);
        scope.assert.deepEqual(fixture.commands, [ 'paths', 'report' ]);
        const childCoverage = session.childProcess;
        scope.require.defined(childCoverage);
        scope.assert.deepEqual(childCoverage, {
            environment: { NODE_DISABLE_COMPILE_CACHE: '1', NODE_V8_COVERAGE: request.paths.rawDataDirectory },
            writablePath: `${request.paths.rawDataDirectory}/*`
        });
        scope.assert.equal(fixture.environment.NODE_V8_COVERAGE, 'previous');
        return scope.assert.collect();
    }),
    test(
        'disposes a session before it starts without touching the profiler',
        async function (scope) {
            const fixture = coverageCollectionFixture([], 'previous');
            const session = await createCoverageCollection(request, fixture.runtime);
            await session.dispose();
            await session.dispose();
            scope.assert.deepEqual(fixture.commands, [ 'paths' ]);
            scope.assert.equal(fixture.environment.NODE_V8_COVERAGE, 'previous');
            return scope.assert.collect();
        }
    ),
    test('disposes a started session once and restores its environment', async function (scope) {
        const fixture = coverageCollectionFixture([], undefined);
        const session = await createCoverageCollection(request, fixture.runtime);
        await session.start();
        await session.dispose();
        await session.dispose();
        scope.assert.deepEqual(fixture.commands, [
            'paths',
            'connect',
            'enable',
            'start',
            'stop',
            'disable',
            'disconnect'
        ]);
        scope.assert.false(Object.hasOwn(fixture.environment, 'NODE_V8_COVERAGE'));
        return scope.assert.collect();
    }),
    table({
        title: 'preserves coverage startup errors',
        cases: [ 'connect', 'enable', 'start' ],
        caseTitle(command) {
            return command;
        },
        async test(scope) {
            const command = scope.parameters;

            const fixture = coverageCollectionFixture([ command ], undefined);
            const session = await createCoverageCollection(request, fixture.runtime);
            await scope.assert.rejects(async function startCoverage() {
                await session.start();
            }, { message: `${command} failed` });
            await session.dispose();
            scope.assert.false(Object.hasOwn(fixture.environment, 'NODE_V8_COVERAGE'));
            return scope.assert.collect();
        }
    }),
    table({
        title: 'reports collection errors and restores the environment',
        cases: [ 'take', 'write', 'stop', 'disable' ],
        caseTitle(command) {
            return command;
        },
        async test(scope) {
            const fixture = coverageCollectionFixture([ scope.parameters ], 'previous');
            const session = await createCoverageCollection(request, fixture.runtime);
            await session.start();
            const result = await session.finalize(runResultFactory.build(), true);
            scope.assert.equal(result.status, 'failed');
            scope.assert.equal(result.runnerErrors[0]?.subtype, 'coverage');
            scope.assert.equal(result.runnerErrors[0]?.message, `Coverage failed: ${scope.parameters} failed`);
            scope.assert.equal(fixture.environment.NODE_V8_COVERAGE, 'previous');
            scope.assert.deepEqual(fixture.reports, []);
            return scope.assert.collect();
        }
    }),
    test('preserves report-generation failures after successful collection', async function (scope) {
        const fixture = coverageCollectionFixture([ 'report' ], undefined);
        const session = await createCoverageCollection(request, fixture.runtime);
        await session.start();
        const result = await session.finalize(runResultFactory.build(), true);
        scope.assert.equal(result.status, 'failed');
        scope.assert.equal(result.runnerErrors[0]?.message, 'Coverage failed: report failed');
        scope.assert.deepEqual(result.artifacts, []);
        return scope.assert.collect();
    }),
    test(
        'reports every failed threshold without discarding collected evidence',
        async function (scope: TestScope) {
            const fixture = coverageCollectionFixture([], undefined);
            const session = await createCoverageCollection({
                ...request,
                coverage: { ...request.coverage, thresholds: { lines: 90, functions: 90, branches: 90 } }
            }, fixture.runtime);
            const result = await session.finalize(runResultFactory.build(), true);
            scope.assert.equal(result.status, 'failed');
            scope.assert.equal(result.artifacts.length, 1);
            const error = result.runnerErrors[0];
            scope.require.defined(error);
            scope.assert.deepEqual(error.diagnostics, [
                { label: 'Coverage lines', value: '66.67% is below 90%' },
                { label: 'Coverage functions', value: '50% is below 90%' },
                { label: 'Coverage branches', value: '75% is below 90%' }
            ]);
            return scope.assert.collect();
        }
    )
]);
