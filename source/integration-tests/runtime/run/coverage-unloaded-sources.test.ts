import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { table, suite, test } from '@overkill-dev/test';

import { CoverageReport } from 'monocart-coverage-reports';

import { collectCoverageScript, withCoverageSources } from '../../../test-support/coverage-source-fixture.ts';
import { generateCoverageReports } from '../../../run/coverage-reporting.ts';

export const testNode = suite('Coverage unloaded sources', [
    test(
        'all-files reporting synthesizes unloaded-only sources without changing native raw data',
        async function (scope) {
            await withCoverageSources([
                { file: 'runner.mjs', loaded: false, source: 'export const seed = 42;\n' },
                { file: 'unloaded.ts', loaded: false, source: 'export function value(): number { return 42; }\n' }
            ], async function verifyUnloaded(fixture) {
                await collectCoverageScript(fixture, 'runner.mjs');
                const files = await readdir(fixture.rawDataDirectory);
                const before = await Promise.all(files.map(async function rawData(file) {
                    return await readFile(path.join(fixture.rawDataDirectory, file), 'utf8');
                }));
                const result = await generateCoverageReports({
                    ...fixture,
                    outputs: [ 'lcov' ],
                    sourceScope: { exclude: [], excludedFiles: new Set(), include: [ 'unloaded.ts' ], mode: 'all' }
                });
                const after = await Promise.all(files.map(async function rawData(file) {
                    return await readFile(path.join(fixture.rawDataDirectory, file), 'utf8');
                }));

                scope.assert.deepEqual(after, before);
                scope.assert.equal(result.summary.functions.total, 1);
                scope.assert.equal(result.summary.functions.covered, 0);
                scope.assert.true(result.summary.lines.total > 0);
                scope.assert.equal(result.summary.lines.covered, 0);
            });
            return scope.assert.collect();
        }
    ),
    test('includes unexecuted sources once across nested and sibling directories', async function (scope) {
        const source = 'export function value(): number { return 42; }\n';
        await withCoverageSources([
            { file: 'runner.mjs', loaded: false, source: 'export const seed = 42;\n' },
            { file: 'packages/value.ts', loaded: false, source },
            { file: 'packages/nested/value.ts', loaded: false, source },
            { file: 'tools/value.ts', loaded: false, source },
            { file: 'scratch/value.ts', loaded: false, source }
        ], async function verifySelectedSources(fixture) {
            await collectCoverageScript(fixture, 'runner.mjs');
            const result = await generateCoverageReports({
                ...fixture,
                outputs: [ 'lcov' ],
                sourceScope: {
                    exclude: [],
                    excludedFiles: new Set(),
                    include: [ 'packages/**/*.ts', 'tools/**/*.ts' ],
                    mode: 'all'
                }
            });
            const lcov = await readFile(path.join(fixture.coverageDirectory, 'lcov.info'), 'utf8');
            scope.assert.includes(lcov, 'packages/value.ts');
            scope.assert.includes(lcov, 'packages/nested/value.ts');
            scope.assert.includes(lcov, 'tools/value.ts');
            scope.assert.false(lcov.includes('scratch/value.ts'));
            scope.assert.equal(lcov.match(/^SF:/gmu)?.length, 3);
            scope.assert.deepEqual(result.summary.functions, { covered: 0, total: 3 });
        });
        return scope.assert.collect();
    }),
    table({
        title: 'coverage rejects empty executable scope',
        cases: [ 'types.ts', 'missing.ts' ],
        caseTitle(include) {
            return include;
        },
        async test(scope) {
            const include = scope.parameters;

            await withCoverageSources([
                {
                    file: 'types.ts',
                    loaded: true,
                    source: '/** Domain contract. */\nexport interface Value { value: number; }\n'
                }
            ], async function verifyEmpty(fixture) {
                await scope.assert.rejects(async function reportEmptySources() {
                    await generateCoverageReports({
                        ...fixture,
                        outputs: [],
                        sourceScope: {
                            exclude: [],
                            excludedFiles: new Set(),
                            include: [ include ],
                            mode: 'all'
                        }
                    });
                }, { message: 'Coverage source selection contains no executable sources.' });
            });
            return scope.assert.collect();
        }
    }),
    test(
        'coverage rejects missing native data instead of synthesizing a successful run',
        async function (scope) {
            await withCoverageSources([
                { file: 'value.ts', loaded: false, source: 'export const value = 42;\n' }
            ], async function verifyNoNativeData(fixture) {
                await scope.assert.rejects(async function reportMissingNativeData() {
                    await generateCoverageReports({
                        ...fixture,
                        outputs: [],
                        sourceScope: { exclude: [], excludedFiles: new Set(), include: [ '*.ts' ], mode: 'all' }
                    });
                }, { message: 'Coverage collection produced no native V8 data.' });
            });
            return scope.assert.collect();
        }
    ),
    test('coverage rejects corrupt native data', async function (scope) {
        await withCoverageSources([], async function verifyCorruptData(fixture) {
            await writeFile(path.join(fixture.rawDataDirectory, 'coverage-fixture.json'), '{');
            await scope.assert.rejects(async function reportCorruptData() {
                await generateCoverageReports({
                    ...fixture,
                    outputs: [],
                    sourceScope: { exclude: [], excludedFiles: new Set(), mode: 'loaded' }
                });
            }, { type: SyntaxError });
        });
        return scope.assert.collect();
    }),
    test('coverage does not reuse backend cache from an interrupted report', async function (scope) {
        await withCoverageSources([
            { file: 'value.mjs', loaded: true, source: 'export const value = 42;\n' },
            { file: 'unloaded.ts', loaded: false, source: 'export function value(): number { return 42; }\n' }
        ], async function verifyFreshCache(fixture) {
            const interrupted = new CoverageReport({ outputDir: fixture.coverageDirectory, logging: 'off' });

            await interrupted.addFromDir(fixture.rawDataDirectory);
            const result = await generateCoverageReports({
                ...fixture,
                outputs: [],
                sourceScope: { exclude: [], excludedFiles: new Set(), include: [ 'unloaded.ts' ], mode: 'all' }
            });

            scope.assert.equal(result.summary.functions.total, 1);
            scope.assert.equal(result.summary.functions.covered, 0);
            scope.assert.equal(result.summary.lines.covered, 0);
        });
        return scope.assert.collect();
    })
]);
