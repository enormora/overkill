import { test } from '@overkill-dev/test';
import ts from 'typescript';

export const testNode = test('parses a TypeScript statement', function (scope) {
    const source = ts.createSourceFile('example.ts', 'const value: number = 1;', ts.ScriptTarget.Latest);
    scope.assert.length(source.statements, 1);
    return scope.assert.collect();
});
