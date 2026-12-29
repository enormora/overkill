import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { table, suite } from '@overkill-dev/test';

import { fromObject } from 'convert-source-map';
import { encodedMap, presortedDecodedMap } from '@jridgewell/trace-mapping';
import typescript from 'typescript';
import { createCoverageTranspiler } from '../../../test-support/coverage-transpilation.ts';

import { collectCoverageScript, withCoverageSources } from '../../../test-support/coverage-source-fixture.ts';
import { generateCoverageReports } from '../../../run/coverage-reporting.ts';

const transformCoverageFixture = createCoverageTranspiler(typescript);
const source = 'export function value(): number { return 42; }\nvalue();\n';
const typeOnlySource = '/** Domain type. */\nexport type Value = number;\n';

export const testNode = suite('Coverage map content', [
    table({
        title: 'resolves original coverage without counting generated containers',
        cases: [ 'missing-content', 'virtual-source', 'type-only' ],
        caseTitle(scenario) {
            return scenario;
        },
        async test(scope) {
            const scenario = scope.parameters;

            const original = scenario === 'type-only' ? typeOnlySource : source;
            const compiled = transformCoverageFixture(original, {
                filePath: 'value.ts',
                sourceMapOptions: { compiledFilename: 'compiled.mjs' }
            });
            const map = {
                ...compiled.sourceMap,
                sources: [ scenario === 'virtual-source' ? 'webpack://virtual/value.ts' : 'value.ts' ],
                sourcesContent: [ null ]
            };

            await withCoverageSources([
                { file: 'value.ts', loaded: false, source: original },
                { file: 'unrelated.mjs', loaded: true, source: 'export const value = 42;\n' },
                {
                    file: 'compiled.mjs',
                    loaded: false,
                    source: `${compiled.code}\n${fromObject(map).toComment()}\n`
                }
            ], async function verifyOriginal(fixture) {
                await collectCoverageScript(fixture, 'compiled.mjs');
                const result = await generateCoverageReports({
                    ...fixture,
                    outputs: [ 'lcov' ],
                    sourceScope: { exclude: [], excludedFiles: new Set(), mode: 'loaded' }
                });
                const lcov = await readFile(path.join(fixture.coverageDirectory, 'lcov.info'), 'utf8');

                scope.assert.includes(lcov, 'unrelated.mjs');
                scope.assert.false(lcov.includes('compiled.mjs'));
                if (scenario === 'missing-content') {
                    scope.assert.includes(lcov, 'value.ts');
                    scope.assert.equal(result.summary.functions.covered, 1);
                } else {
                    scope.assert.false(lcov.includes('value.ts'));
                    scope.assert.equal(result.summary.lines.total, 1);
                }
            });
            return scope.assert.collect();
        }
    }),
    table({
        title: 'rejects source-map coordinates outside the original',
        cases: [ 'source-index', 'name-index' ],
        caseTitle(scenario) {
            return scenario;
        },
        async test(scope) {
            const scenario = scope.parameters;

            const compiled = transformCoverageFixture(source, {
                filePath: 'value.ts',
                sourceMapOptions: { compiledFilename: 'value.mjs' }
            });
            const map = encodedMap(presortedDecodedMap({
                version: 3,
                sources: [ 'value.ts' ],
                sourcesContent: [ source ],
                names: [],
                mappings: [ [ scenario === 'source-index' ? [ 0, 1, 0, 0 ] : [ 0, 0, 0, 0, 1 ] ] ]
            }));

            await withCoverageSources([
                {
                    file: 'compiled.mjs',
                    loaded: true,
                    source: `${compiled.code}\n${fromObject(map).toComment()}\n`
                }
            ], async function verifyInvalidIndex(fixture) {
                const url = pathToFileURL(path.join(fixture.projectRoot, 'compiled.mjs')).href;
                await scope.assert.rejects(async function reportInvalidMapping() {
                    await generateCoverageReports({
                        ...fixture,
                        outputs: [],
                        sourceScope: { exclude: [], excludedFiles: new Set(), mode: 'loaded' }
                    });
                }, {
                    message: `Coverage source map failed for ${url}: Error: Source map has no usable original mappings.`
                });
            });
            return scope.assert.collect();
        }
    })
]);
