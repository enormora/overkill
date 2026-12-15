import { type TestScope, suite, test } from '@overkill-dev/test';

import type { V8CoverageEntry } from 'monocart-coverage-reports';

import { memoryCoverageAccess } from '../../../test-support/coverage-source-memory.ts';
import { prepareCoverageSources, type CoverageSourceScope } from '../../../run/coverage-source-selection.ts';

const source = 'export const value: number = 42;';
const scriptUrl = 'file:///project/source/value.ts';
const input = { projectRoot: '/project', rawDataDirectory: '/project/raw' };
const loadedScope: CoverageSourceScope = {
    mode: 'loaded',
    exclude: [ '**/*.test.ts' ],
    excludedFiles: new Set([ '/project/test.ts' ])
};
const files = {
    '/project/source/value.ts': source,
    '/project/source/types.ts': 'export type Value = number;'
};
const batches = [ { entries: [ { url: scriptUrl } ], sourceMaps: {} } ];

export const testNode = suite('native TypeScript coverage source selection', [
    test('normalizes native TypeScript entries without changing V8 offsets', async function (scope: TestScope) {
        const selected = await prepareCoverageSources(
            { ...input, sourceScope: loadedScope },
            memoryCoverageAccess(files, batches)
        );
        const entry: V8CoverageEntry = {
            url: scriptUrl,
            functions: [ {
                functionName: '',
                isBlockCoverage: true,
                ranges: [ { startOffset: 0, endOffset: source.length, count: 1 } ]
            } ]
        };
        await selected.onEntry(entry);
        scope.require.defined(entry.source);
        scope.assert.equal(entry.source.length, source.length);
        scope.assert.false(entry.source.includes(': number'));
        scope.assert.includes(entry.source, 'export const value');
        scope.assert.equal(Reflect.get(entry, 'fake'), false);
        return scope.assert.collect();
    }),
    test('strips types from unloaded TypeScript sources before reporting', async function (scope: TestScope) {
        const sourceScope: CoverageSourceScope = { ...loadedScope, mode: 'all', include: [ 'source/**/*.ts' ] };
        const { all } = await prepareCoverageSources({ ...input, sourceScope }, memoryCoverageAccess(files, []));
        scope.require.defined(all);
        const entry = { url: scriptUrl, source };
        await all.transformer(entry);
        scope.assert.false(entry.source.includes(': number'));
        scope.assert.equal(entry.source.length, source.length);
        return scope.assert.collect();
    }),
    test('excludes unloaded type-only sources from all-files reporting', async function (scope) {
        const sourceScope: CoverageSourceScope = { ...loadedScope, mode: 'all', include: [ 'source/**/*.ts' ] };
        const selected = await prepareCoverageSources({ ...input, sourceScope }, memoryCoverageAccess(files, []));
        scope.assert.deepEqual(Object.keys(files).filter(selected.sourceIncluded), [ '/project/source/value.ts' ]);
        return scope.assert.collect();
    })
]);
