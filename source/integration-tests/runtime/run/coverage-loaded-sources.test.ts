import { suite, test } from '@overkill-dev/test';

import { memoryCoverageSources, coverageSourceMap } from '../../../test-support/coverage-source-memory.ts';
import { prepareLoadedCoverageSources } from '../../../run/coverage-loaded-sources.ts';

const source = 'export const value = 42;';
const compiledUrl = 'file:///project/compiled.js';
function includeSource(): boolean {
    return true;
}

export const testNode = suite('loaded TypeScript coverage source selection', [
    test('retains executable scripts and excludes TypeScript declarations', async function (scope) {
        const memory = memoryCoverageSources({
            '/project/runtime.ts': source,
            '/project/types.ts': 'export type Value = number;'
        });
        const result = await prepareLoadedCoverageSources({
            cache: memory.cache,
            projectRoot: '/project',
            includeSource,
            excludedFiles: new Set(),
            batches: [ {
                entries: [ { url: 'file:///project/runtime.ts' }, { url: 'file:///project/types.ts' } ],
                sourceMaps: {}
            } ]
        });
        scope.assert.deepEqual(Array.from(result.entries), [ 'file:///project/runtime.ts' ]);
        scope.assert.deepEqual(Array.from(result.sources), [ '/project/runtime.ts' ]);
        scope.assert.equal(result.maps.size, 0);
        return scope.assert.collect();
    }),
    test('excludes type-only originals while retaining their map', async function (scope) {
        const memory = memoryCoverageSources({ '/project/compiled.js': source });
        const map = coverageSourceMap([ 'source/types.ts' ], [ 'export type Value = number;' ]);
        const result = await prepareLoadedCoverageSources({
            cache: memory.cache,
            projectRoot: '/project',
            includeSource,
            excludedFiles: new Set(),
            batches: [ { entries: [ { url: compiledUrl } ], sourceMaps: { [compiledUrl]: { data: map } } } ]
        });
        scope.assert.deepEqual(
            { sources: Array.from(result.sources), mapCount: result.maps.size },
            { sources: [], mapCount: 1 }
        );
        return scope.assert.collect();
    })
]);
