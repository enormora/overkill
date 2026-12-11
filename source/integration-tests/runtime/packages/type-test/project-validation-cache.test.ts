import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { suite, test } from '@overkill-dev/test';

import { loadProject } from '../../../../packages/type-test/frozen-project.ts';
import type { FrozenInputs } from '../../../../packages/type-test/frozen-inputs.ts';
import { verifyProjectInputs } from '../../../../packages/type-test/project-input-verifier.ts';
import { projectDiagnostics } from '../../../../packages/type-test/project-diagnostics.ts';
import { validateCompilerProject } from '../../../../packages/type-test/project-validation-cache.ts';
import { frozenTypeProject } from '../../../../test-support/frozen-type-project.ts';

type Validation = { readonly validations: number; readonly dependency: FrozenInputs['files'][number] | undefined; };

async function validateProject(directory: string, dependency: string, signal: AbortSignal): Promise<Validation> {
    await using ownership = new AsyncDisposableStack();
    const project = await loadProject(
        join(directory, 'tsconfig.json'),
        { kind: 'package', specifier: 'typescript-beta', version: '7.1.0-beta' },
        process.cwd(),
        signal
    );
    ownership.use(project.ownership);
    const pending: (() => Promise<void>)[] = [];
    await validateCompilerProject({ project, scope: null }, signal, async function readDiagnosticInput() {
        project.observation.fs.readFile(dependency);
    }, function remember(save) {
        pending.push(save);
    });
    const inputs = project.observation.snapshot();
    verifyProjectInputs(inputs, signal);
    for (const save of pending) {
        await save();
    }
    return {
        validations: pending.length,
        dependency: inputs.files.find(function observed(input) {
            return input.path === dependency;
        })
    };
}

async function validateFiles(directory: string, files: readonly string[], signal: AbortSignal): Promise<void> {
    await using ownership = new AsyncDisposableStack();
    const project = await loadProject(
        join(directory, 'tsconfig.json'),
        { kind: 'package', specifier: 'typescript-beta', version: '7.1.0-beta' },
        process.cwd(),
        signal
    );
    ownership.use(project.ownership);
    const diagnostics = new Map(files.map(function admitFile(file) {
        return [ join(directory, file), null ];
    }));
    const pending: (() => Promise<void>)[] = [];
    await project.execute(signal, async function validate() {
        await validateCompilerProject({ project, scope: diagnostics }, signal, async function check() {
            await projectDiagnostics(project, diagnostics, signal, []);
        }, function remember(save) {
            pending.push(save);
        });
    });
    for (const save of pending) {
        await save();
    }
}

export const testNode = suite('type-test project diagnostics cache', [
    test('reuses diagnostics with additional inputs and rechecks them after a change', async function (scope) {
        const directory = await frozenTypeProject(scope.cleanup, {
            'tsconfig.json': '{"compilerOptions":{"types":[],"noLib":true},"files":["case.ts"]}',
            'case.ts': 'export type Value = string;',
            'diagnostics.txt': 'original'
        });
        const dependency = join(directory, 'diagnostics.txt');
        const cold = await validateProject(directory, dependency, scope.signal);
        const warm = await validateProject(directory, dependency, scope.signal);
        scope.assert.deepEqual(
            { cold: cold.validations, warm },
            { cold: 1, warm: { validations: 0, dependency: cold.dependency } }
        );
        await writeFile(dependency, 'changed');
        const changed = await validateProject(directory, dependency, scope.signal);
        scope.assert.equal(changed.validations, 1);
        scope.assert.notEqual(changed.dependency?.value, cold.dependency?.value);
        return scope.assert.collect();
    }),
    test('does not reuse narrow validation for a broader file scope', async function (scope) {
        const directory = await frozenTypeProject(scope.cleanup, {
            'tsconfig.json': '{"compilerOptions":{"types":[]},"files":["included.ts","excluded.ts"]}',
            'included.ts': 'export type Value = string;',
            'excluded.ts': 'export const invalid: number = "wrong";'
        });
        await validateFiles(directory, [ 'included.ts' ], scope.signal);
        await validateFiles(directory, [ 'included.ts' ], scope.signal);
        await scope.assert.rejects(async function () {
            await validateFiles(directory, [ 'included.ts', 'excluded.ts' ], scope.signal);
        }, { message: /excluded\.ts:\d+:\d+: TS2322/u });
        return scope.assert.collect();
    })
]);
