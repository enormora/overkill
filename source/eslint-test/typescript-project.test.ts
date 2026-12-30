import { resolve } from 'node:path';

import { suite, test } from '@overkill-dev/test';

import { createTypeScriptProject, type TypeScriptProject, type TypeScriptRuleProject } from './typescript-project.ts';

const cwd = import.meta.dirname;
const entry = resolve(cwd, 'entry.ts');

function withTypeScriptProject(
    config: TypeScriptRuleProject | 'syntax',
    check: (project: TypeScriptProject) => void
): void {
    const project = createTypeScriptProject(cwd, config);
    try {
        check(project);
    } finally {
        project.close();
    }
}

export const testNode = suite('virtual TypeScript rule projects', [
    test('opens a syntax-only file without a TSConfig', function (scope) {
        withTypeScriptProject('syntax', function (project) {
            const code = 'const entry: number = 1;';
            scope.assert.equal(project.openFile(entry, code).sourceFile.text, code);
            project.close();
        });
        return scope.assert.collect();
    }),
    test('replaces the input while keeping virtual dependencies', function (scope) {
        const dependency = 'export const value = 42;';
        const firstCode = 'import { value } from "./dependency"; value;';
        const editedCode = 'import { value } from "./dependency"; value + 1;';
        withTypeScriptProject({
            configPath: 'tsconfig.json',
            files: {
                'tsconfig.json': '{"files":["entry.ts","dependency.ts"]}',
                'entry.ts': '',
                'dependency.ts': dependency
            }
        }, function (project) {
            const first = project.openFile(entry, firstCode);
            const edited = project.openFile(entry, editedCode);
            scope.assert.equal(first.sourceFile.text, firstCode);
            scope.assert.equal(edited.sourceFile.text, editedCode);
            scope.assert.equal(edited.project.program.getSourceFile(resolve(cwd, 'dependency.ts'))?.text, dependency);
            scope.assert.throws(function openExcludedFile() {
                project.openFile(resolve(cwd, 'excluded.ts'), '');
            }, { message: `The TypeScript rule project did not include ${resolve(cwd, 'excluded.ts')}.` });
        });
        return scope.assert.collect();
    }),
    test('requires the TSConfig to exist among the virtual files', function (scope) {
        scope.assert.throws(function openMissingConfig() {
            createTypeScriptProject(cwd, { configPath: 'tsconfig.json', files: {} });
        }, { message: 'The TypeScript rule project must contain its TSConfig.' });
        return scope.assert.collect();
    })
]);
