import { table, suite, test } from '@overkill-dev/test';

import { fromObject } from 'convert-source-map';

import { memoryCoverageSources, coverageSourceMap } from '../test-support/coverage-source-memory.ts';
import { prepareLoadedCoverageSources } from './coverage-loaded-sources.ts';

const source = 'export const value = 42;';
const compiledUrl = 'file:///project/compiled.js';
const sourcePath = '/project/source/value.js';
function includeSource(): boolean {
    return true;
}

export const testNode = suite('loaded coverage source selection', [
    test(
        'ignores sources outside the project and unsupported script locations',
        async function (scope) {
            const memory = memoryCoverageSources({});
            const urls = [
                'node:fs',
                'https://example.test/code.js',
                'file:///other/code.js',
                'file:///project/node_modules/dependency/code.js',
                'file:///project/image.png'
            ];
            const result = await prepareLoadedCoverageSources({
                cache: memory.cache,
                projectRoot: '/project',
                includeSource,
                excludedFiles: new Set(),
                batches: [ {
                    entries: urls.map(function entry(url) {
                        return { url };
                    }),
                    sourceMaps: {}
                } ]
            });
            scope.assert.deepEqual(Array.from(result.sources), []);
            scope.assert.deepEqual(memory.reads, []);
            return scope.assert.collect();
        }
    ),
    test('applies source selection to scripts without source maps', async function (scope) {
        const memory = memoryCoverageSources({ '/project/runtime.js': source });
        const result = await prepareLoadedCoverageSources({
            cache: memory.cache,
            projectRoot: '/project',
            includeSource: function rejectSource() {
                return false;
            },
            excludedFiles: new Set(),
            batches: [ { entries: [ { url: 'file:///project/runtime.js' } ], sourceMaps: {} } ]
        });
        scope.assert.deepEqual(Array.from(result.entries), []);
        return scope.assert.collect();
    }),
    test('deduplicates scripts across native coverage batches', async function (scope) {
        const memory = memoryCoverageSources({ '/project/runtime.js': source });
        const batch = { entries: [ { url: 'file:///project/runtime.js' } ], sourceMaps: {} };
        const result = await prepareLoadedCoverageSources({
            cache: memory.cache,
            projectRoot: '/project',
            includeSource,
            excludedFiles: new Set(),
            batches: [ batch, batch ]
        });
        scope.assert.deepEqual(Array.from(result.entries), [ 'file:///project/runtime.js' ]);
        scope.assert.deepEqual(Array.from(result.sources), [ '/project/runtime.js' ]);
        return scope.assert.collect();
    }),
    table({
        title: 'resolves cached originals with embedded or missing content',
        cases: [ source, null ],
        caseTitle(content) {
            return content === null ? 'missing' : 'embedded';
        },
        async test(scope) {
            const require: typeof scope.require = scope.require;

            const memory = memoryCoverageSources({ '/project/compiled.js': source, [sourcePath]: source });
            const map = coverageSourceMap([ 'source/value.js' ], [ scope.parameters ]);
            const result = await prepareLoadedCoverageSources({
                cache: memory.cache,
                projectRoot: '/project',
                includeSource,
                excludedFiles: new Set(),
                batches: [ { entries: [ { url: compiledUrl } ], sourceMaps: { [compiledUrl]: { data: map } } } ]
            });
            scope.assert.deepEqual(Array.from(result.sources), [ sourcePath ]);
            const resolved = result.maps.get(compiledUrl);
            require.defined(resolved);
            scope.assert.deepEqual(resolved, {
                ...map,
                sources: [ 'file:///project/source/value.js' ],
                sourcesContent: [ source ]
            });
            scope.assert.equal(memory.reads.includes(sourcePath), scope.parameters === null);
            return scope.assert.collect();
        }
    }),
    test('ignores compiled scripts whose source map points to no original code', async function (scope) {
        const memory = memoryCoverageSources({ '/project/compiled.js': 'export {};' });
        const map = { ...coverageSourceMap([ 'source/value.js' ], [ source ]), mappings: '' };
        const result = await prepareLoadedCoverageSources({
            cache: memory.cache,
            projectRoot: '/project',
            includeSource,
            excludedFiles: new Set(),
            batches: [ { entries: [ { url: compiledUrl } ], sourceMaps: { [compiledUrl]: { data: map } } } ]
        });
        scope.assert.deepEqual(Array.from(result.entries), []);
        return scope.assert.collect();
    }),
    test('prefers an inline source map over cached mappings', async function (scope) {
        const inline = coverageSourceMap([ 'source/value.js' ], [ source ]);
        const memory = memoryCoverageSources({
            '/project/compiled.js': `${source}\n${fromObject(inline).toComment()}`
        });
        const result = await prepareLoadedCoverageSources({
            cache: memory.cache,
            projectRoot: '/project',
            includeSource,
            excludedFiles: new Set(),
            batches: [ {
                entries: [ { url: compiledUrl } ],
                sourceMaps: { [compiledUrl]: { data: coverageSourceMap([ 'wrong.js' ], [ source ]) } }
            } ]
        });
        scope.assert.deepEqual(Array.from(result.sources), [ sourcePath ]);
        return scope.assert.collect();
    }),
    test('projects a test-file exclusion through an unambiguous source map', async function (scope) {
        const memory = memoryCoverageSources({ '/project/compiled.js': source });
        const map = coverageSourceMap([ 'source/value.js' ], [ source ]);
        const result = await prepareLoadedCoverageSources({
            cache: memory.cache,
            projectRoot: '/project',
            includeSource,
            excludedFiles: new Set([ '/project/compiled.js' ]),
            batches: [ { entries: [ { url: compiledUrl } ], sourceMaps: { [compiledUrl]: { data: map } } } ]
        });
        scope.assert.deepEqual(Array.from(result.excludedFiles), [ '/project/compiled.js', sourcePath ]);
        scope.assert.deepEqual(Array.from(result.sources), []);
        return scope.assert.collect();
    }),
    test(
        'preserves distinct originals when an excluded container has multiple sources',
        async function (scope) {
            const memory = memoryCoverageSources({ '/project/compiled.js': source });
            const map = coverageSourceMap([ 'source/value.js', 'source/other.js' ], [ source, source ]);
            const result = await prepareLoadedCoverageSources({
                cache: memory.cache,
                projectRoot: '/project',
                includeSource,
                excludedFiles: new Set([ '/project/compiled.js' ]),
                batches: [ { entries: [ { url: compiledUrl } ], sourceMaps: { [compiledUrl]: { data: map } } } ]
            });
            scope.assert.deepEqual(Array.from(result.excludedFiles), [ '/project/compiled.js' ]);
            scope.assert.deepEqual(Array.from(result.sources), [ sourcePath, '/project/source/other.js' ]);
            return scope.assert.collect();
        }
    ),
    table({
        title: 'excludes non-executable originals',
        cases: [ 'webpack://virtual/value.js', 'file:///project/source/value.txt' ],
        caseTitle(url) {
            return url;
        },
        async test(scope) {
            const url = scope.parameters;

            const memory = memoryCoverageSources({ '/project/compiled.js': source });
            const map = coverageSourceMap([ url ], [ source ]);
            const result = await prepareLoadedCoverageSources({
                cache: memory.cache,
                projectRoot: '/project',
                includeSource,
                excludedFiles: new Set(),
                batches: [ { entries: [ { url: compiledUrl } ], sourceMaps: { [compiledUrl]: { data: map } } } ]
            });
            scope.assert.deepEqual(Array.from(result.sources), []);
            scope.assert.equal(result.maps.size, 1);
            return scope.assert.collect();
        }
    }),
    test('does not read excluded originals without embedded content', async function (scope) {
        const memory = memoryCoverageSources({ '/project/compiled.js': source });
        const map = coverageSourceMap([ 'source/value.js' ], [ null ]);
        const result = await prepareLoadedCoverageSources({
            cache: memory.cache,
            projectRoot: '/project',
            includeSource: function rejectOriginal() {
                return false;
            },
            excludedFiles: new Set(),
            batches: [ { entries: [ { url: compiledUrl } ], sourceMaps: { [compiledUrl]: { data: map } } } ]
        });
        scope.assert.deepEqual(Array.from(result.sources), []);
        scope.assert.deepEqual(memory.reads, [ '/project/compiled.js' ]);
        return scope.assert.collect();
    }),
    test('attributes invalid cached source maps to their generated script', async function (scope) {
        const memory = memoryCoverageSources({ '/project/compiled.js': source });
        await scope.assert.rejects(async function resolveInvalidMap() {
            return await prepareLoadedCoverageSources({
                cache: memory.cache,
                projectRoot: '/project',
                includeSource,
                excludedFiles: new Set(),
                batches: [ {
                    entries: [ { url: compiledUrl } ],
                    sourceMaps: { [compiledUrl]: { data: { version: 3, sources: [], mappings: '?' } } }
                } ]
            });
        }, {
            message: `Coverage source map failed for file:///project/compiled.js: ${
                JSON.stringify(
                    [ {
                        origin: 'string',
                        code: 'invalid_format',
                        format: 'regex',
                        pattern: '/^[A-Za-z0-9+/;,]*$/u',
                        path: [ 'mappings' ],
                        message: 'Invalid string: must match pattern /^[A-Za-z0-9+/;,]*$/u'
                    } ],
                    null,
                    2
                )
            }`
        });
        return scope.assert.collect();
    })
]);
