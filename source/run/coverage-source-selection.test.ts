import { type TestScope, suite, test } from '@overkill-dev/test';

import { memoryCoverageAccess, coverageSourceMap } from '../test-support/coverage-source-memory.ts';
import { installNodePlatform } from '../platform/install-node-platform.ts';
import { prepareCoverageSources, type CoverageSourceScope } from './coverage-source-selection.ts';

installNodePlatform();

const source = 'export const value = 42;';
const scriptUrl = 'file:///project/source/value.js';
const input = { projectRoot: '/project', rawDataDirectory: '/project/raw' };
const loadedScope: CoverageSourceScope = {
    mode: 'loaded',
    exclude: [ '**/*.test.js' ],
    excludedFiles: new Set([ '/project/test.js' ])
};
const files = {
    '/project/source/value.js': source,
    '/project/source/other.mjs': 'export const other = 1;',
    '/project/source/image.png': 'ignored',
    '/project/source/case.test.js': 'export const test = 1;',
    '/project/node_modules/dependency.js': source,
    '/outside/value.js': source
};
const batches = [ { entries: [ { url: scriptUrl } ], sourceMaps: {} } ];

export const testNode = suite('coverage source policy', [
    test('loaded mode retains only eligible loaded sources', async function (scope) {
        const selected = await prepareCoverageSources(
            { ...input, sourceScope: loadedScope },
            memoryCoverageAccess(files, batches)
        );
        scope.assert.equal(selected.all, null);
        scope.assert.true(selected.entryIncluded({ url: scriptUrl }));
        scope.assert.false(selected.entryIncluded({ url: 'file:///project/source/other.mjs' }));
        scope.assert.true(selected.sourceIncluded('source/value.js'));
        scope.assert.false(selected.sourceIncluded('source/other.mjs'));
        scope.assert.deepEqual(selected.batches, batches);
        return scope.assert.collect();
    }),
    test(
        'all mode includes unloaded scripts that match the configured patterns',
        async function (scope: TestScope) {
            const sourceScope: CoverageSourceScope = {
                ...loadedScope,
                mode: 'all',
                include: [ 'source/**/*.mjs', 'source/**/*.js' ]
            };
            const selected = await prepareCoverageSources(
                { ...input, sourceScope },
                memoryCoverageAccess(files, batches)
            );
            const { all } = selected;
            scope.require.defined(all);
            scope.assert.deepEqual(Object.keys(files).filter(selected.sourceIncluded), [
                '/project/source/value.js',
                '/project/source/other.mjs'
            ]);
            scope.assert.deepEqual(Object.keys(files).filter(all.filter), [
                '/project/source/value.js',
                '/project/source/other.mjs'
            ]);
            scope.assert.deepEqual(all.dir, [ '/project/source' ]);
            return scope.assert.collect();
        }
    ),
    test('honors exact test-file exclusions independently of patterns', async function (scope) {
        const sourceScope: CoverageSourceScope = {
            mode: 'all',
            include: [ 'source/**/*.js' ],
            exclude: [],
            excludedFiles: new Set([ '/project/source/value.js' ])
        };
        const selected = await prepareCoverageSources({ ...input, sourceScope }, memoryCoverageAccess(files, batches));
        scope.assert.false(selected.entryIncluded({ url: scriptUrl }));
        scope.assert.false(selected.sourceIncluded('source/value.js'));
        scope.assert.true(selected.sourceIncluded('source/case.test.js'));
        return scope.assert.collect();
    }),
    test('keeps JavaScript entry content intact', async function (scope) {
        const selected = await prepareCoverageSources(
            { ...input, sourceScope: loadedScope },
            memoryCoverageAccess(files, [ {
                entries: [ { url: 'file:///project/source/other.mjs' } ],
                sourceMaps: {}
            } ])
        );
        const entry = { url: 'file:///project/source/other.mjs', source: 'already provided' };
        await selected.onEntry(entry);
        scope.assert.equal(entry.source, 'already provided');
        return scope.assert.collect();
    }),
    test('attaches resolved source maps to generated containers', async function (scope) {
        const map = coverageSourceMap([ 'source/value.js' ], [ source ]);
        const access = memoryCoverageAccess({ ...files, '/project/compiled.js': 'export const value = 42;' }, [ {
            entries: [ { url: 'file:///project/compiled.js' } ],
            sourceMaps: { 'file:///project/compiled.js': { data: map } }
        } ]);
        const selected = await prepareCoverageSources({ ...input, sourceScope: loadedScope }, access);
        const entry = { url: 'file:///project/compiled.js' };
        await selected.onEntry(entry);
        scope.assert.deepEqual<unknown, unknown>(Reflect.get(entry, 'sourceMap'), {
            ...map,
            sources: [ 'file:///project/source/value.js' ]
        });
        scope.assert.true(selected.sourceIncluded('source/value.js'));
        return scope.assert.collect();
    }),
    test('uses original source URLs for portable report paths', async function (scope) {
        const selected = await prepareCoverageSources(
            { ...input, sourceScope: loadedScope },
            memoryCoverageAccess(files, batches)
        );
        scope.assert.equal(selected.sourcePath('generated', { url: scriptUrl }), 'source/value.js');
        scope.assert.equal(selected.sourcePath('unchanged', { url: 'webpack://virtual/value.js' }), 'unchanged');
        scope.assert.equal(selected.sourcePath('unchanged', {}), 'unchanged');
        return scope.assert.collect();
    }),
    test('does not transform unloaded JavaScript content', async function (scope: TestScope) {
        const sourceScope: CoverageSourceScope = { ...loadedScope, mode: 'all', include: [ 'source/**/*.mjs' ] };
        const { all } = await prepareCoverageSources({ ...input, sourceScope }, memoryCoverageAccess(files, []));
        scope.require.defined(all);
        const entry = { url: 'file:///project/source/other.mjs', source: 'export const other = 1;' };
        await all.transformer(entry);
        scope.assert.equal(entry.source, 'export const other = 1;');
        return scope.assert.collect();
    })
]);
