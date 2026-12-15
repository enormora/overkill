import { suite, test } from '@overkill-dev/test';

import { createCoverageSourceCache } from './coverage-runtime-source.ts';

export const testNode = suite('Coverage runtime source', [
    test('reuses method positions without retaining coverage counts', function (scope) {
        const cache = createCoverageSourceCache();
        const source = 'const box = { replace(value) { return value; } };';
        const inspection = cache.inspect(source, 'source.js');

        for (const count of [ 1, 4, 0 ]) {
            const functions = [ {
                functionName: 'replace',
                isBlockCoverage: true,
                ranges: [ {
                    count,
                    startOffset: source.indexOf('replace'),
                    endOffset: source.indexOf(' }') + 2
                } ]
            } ];
            const expected = [ {
                ...functions[0],
                ranges: [ { ...functions[0]?.ranges[0], startOffset: source.indexOf('(') } ]
            } ];

            scope.assert.deepEqual(inspection.normalize(functions), expected);
            scope.assert.equal(functions[0]?.ranges[0]?.startOffset, source.indexOf('replace'));
        }
        return scope.assert.collect();
    }),
    test('reuses source inspection only for the same file and content', function (scope) {
        const cache = createCoverageSourceCache();
        const source = 'export {};';
        const first = cache.inspect(source, 'source.js');

        scope.assert.true(first === cache.inspect(source, 'source.js'));
        scope.assert.false(first === cache.inspect(source, 'other.js'));
        scope.assert.true(cache.inspect('export const value = 42;', 'source.js').hasRuntime);
        scope.assert.false(first.hasRuntime);
        return scope.assert.collect();
    }),
    test('reads source-map directives only from comments', function (scope) {
        const cache = createCoverageSourceCache();
        const source = 'const value = "//# sourceMappingURL=missing.map";\n' +
            '`//# sourceMappingURL=template.map`;\n' +
            '/[/*]/;\n//# sourceMappingURL=actual.map\n/* block */';

        scope.assert.deepEqual(cache.inspect(source, 'source.js').comments, [
            '//# sourceMappingURL=actual.map',
            '/* block */'
        ]);
        return scope.assert.collect();
    })
]);
