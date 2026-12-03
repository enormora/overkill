import { suite, test } from '@overkill-dev/test';

import { readAnalyzeOptions } from './typescript-parser-options.ts';

const compilerOptions = {
    automaticJsx: false,
    jsxFactory: 'preact.h',
    jsxFragmentFactory: 'preact.Fragment',
    libraryFiles: [ 'lib.es2022.d.ts', 'lib.d.ts' ]
};

export const testNode = suite('TypeScript rule scope options', [
    test('derives scope from the virtual project', function (scope) {
        scope.assert.deepEqual(readAnalyzeOptions({}, compilerOptions), {
            globalReturn: false,
            jsxFragmentName: 'preact',
            jsxPragma: 'preact',
            lib: [ 'es2022', 'lib' ],
            sourceType: 'script'
        });
        return scope.assert.collect();
    }),
    test('honors explicit ESLint options', function (scope) {
        scope.assert.deepEqual(
            readAnalyzeOptions({
                ecmaFeatures: { globalReturn: true },
                jsxFragmentName: 'Fragment',
                jsxPragma: null,
                lib: [ 'es2021' ],
                sourceType: 'module'
            }, compilerOptions),
            {
                globalReturn: true,
                jsxFragmentName: 'Fragment',
                jsxPragma: null,
                lib: [ 'es2021' ],
                sourceType: 'module'
            }
        );
        return scope.assert.collect();
    }),
    test('uses the JSX runtime without introducing a scope variable', function (scope) {
        scope.assert.deepEqual(
            readAnalyzeOptions({ ecmaFeatures: null, jsxPragma: 5, lib: [ 42 ] }, {
                automaticJsx: true,
                jsxFactory: undefined,
                jsxFragmentFactory: undefined,
                libraryFiles: []
            }),
            { globalReturn: false, jsxPragma: null, lib: [], sourceType: 'script' }
        );
        return scope.assert.collect();
    }),
    test('leaves scope defaults to ESLint in syntax-only mode', function (scope) {
        scope.assert.deepEqual(readAnalyzeOptions({ ecmaFeatures: true, lib: 'esnext', sourceType: 'invalid' }, null), {
            globalReturn: false,
            sourceType: 'script'
        });
        return scope.assert.collect();
    })
]);
