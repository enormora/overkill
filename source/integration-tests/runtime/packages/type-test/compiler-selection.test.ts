import { cp, mkdir, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { type TestScope, suite, test } from '@overkill-dev/test';

import { frozenTypeProject } from '../../../../test-support/frozen-type-project.ts';
import {
    resolveCompilerEvidence,
    resolveInstalledCompiler,
    verifyInstalledCompiler
} from '../../../../packages/type-test/installed-compiler.ts';
import { typeTestSettingsSchema } from '../../../../packages/type-test/profile-settings.ts';
import { prepare } from '../../../../packages/type-test/compiler-plan.ts';
import { createEngine } from '../../../../packages/engine/engine.entry-point.ts';

const installed = dirname(createRequire(import.meta.url).resolve('typescript-beta/package.json'));
async function project(cleanup: TestScope['cleanup']): Promise<string> {
    const root = await frozenTypeProject(cleanup, {
        'tsconfig.json': '{"compilerOptions":{"noLib":true,"types":[]},"files":["case.ts"]}',
        'case.ts': 'export type Value = string;'
    });
    await mkdir(join(root, 'node_modules'));
    for (const name of [ 'typescript', 'compiler-alias' ]) {
        await symlink(installed, join(root, 'node_modules', name), 'dir');
    }
    return root;
}
async function compilerWithReplaceableExecutable(
    cleanup: TestScope['cleanup']
): Promise<{ readonly root: string; readonly executable: string; }> {
    const nativePackage = `node_modules/@typescript/typescript-${process.platform}-${process.arch}`;
    const executable = `${nativePackage}/lib/${process.platform === 'win32' ? 'tsc.exe' : 'tsc'}`;
    const root = await frozenTypeProject(cleanup, {
        'package.json': '{}',
        'node_modules/typescript/package.json': '{"name":"typescript","version":"7.1.0-beta"}',
        [`${nativePackage}/package.json`]: '{"version":"7.1.0-beta"}',
        [executable]: 'test compiler original'
    });
    return { root, executable: join(root, executable) };
}

export const testNode = suite('installed compiler selection', [
    test('detects an in-place executable change after recording compiler evidence', async function (scope) {
        const { root, executable } = await compilerWithReplaceableExecutable(scope.cleanup);
        const evidence = await resolveCompilerEvidence(root, { kind: 'local' }, scope.signal);
        await verifyInstalledCompiler(evidence, scope.signal);
        await writeFile(executable, 'test compiler modified');
        await scope.assert.rejects(async function verifyChangedExecutable() {
            await verifyInstalledCompiler(evidence, scope.signal);
        }, { message: /Compiler implementation changed after preparation/u });
        await writeFile(executable, 'test compiler original');
        await verifyInstalledCompiler(evidence, scope.signal);
        return scope.assert.collect();
    }),
    test('resolves local and package aliases from the explicit root', async function (scope) {
        const root = await project(scope.cleanup);
        const local = await resolveInstalledCompiler(root, { kind: 'local' }, scope.signal);
        const alias = await resolveInstalledCompiler(root, {
            kind: 'package',
            specifier: 'compiler-alias',
            version: '7.1.0-beta'
        }, scope.signal);
        scope.assert.equal(local.packageUrl, alias.packageUrl);
        scope.assert.deepEqual(local.files, alias.files);
        scope.assert.equal(local.version, '7.1.0-beta');
        await verifyInstalledCompiler(local, scope.signal);
        return scope.assert.collect();
    }),
    test('rejects missing, mismatched, and unsupported installed compilers', async function (scope) {
        const root = await project(scope.cleanup);
        await scope.assert.rejects(
            async function () {
                return resolveInstalledCompiler(
                    root,
                    { kind: 'package', specifier: 'missing', version: '7.1.0-beta' },
                    scope.signal
                );
            },
            { message: /Cannot find module/u }
        );
        await scope.assert.rejects(
            async function () {
                return resolveInstalledCompiler(root, {
                    kind: 'package',
                    specifier: 'compiler-alias',
                    version: '7.1.0'
                }, scope.signal);
            },
            { message: /exact version/u }
        );
        await mkdir(join(root, 'node_modules', 'unsupported'));
        await writeFile(
            join(root, 'node_modules', 'unsupported', 'package.json'),
            '{"name":"typescript","version":"6.0.3"}'
        );
        await scope.assert.rejects(
            async function () {
                return resolveInstalledCompiler(
                    root,
                    { kind: 'package', specifier: 'unsupported', version: '6.0.3' },
                    scope.signal
                );
            },
            { message: /Unsupported TypeScript/u }
        );
        scope.assert.false(
            typeTestSettingsSchema
                .safeParse({ projectConfigPath: 'tsconfig.json', compiler: { kind: 'version', version: '7.1.0-beta' } })
                .success
        );
        return scope.assert.collect();
    }),
    test(
        'deduplicates one installation and rejects conflicting same-version installations',
        async function (scope) {
            const root = await project(scope.cleanup);
            const engine = createEngine();
            const plan = engine.createTestPlan(
                engine.createRoot({
                    title: 'selection',
                    annotations: {},
                    controls: {},
                    children: [
                        engine.createSkippedTestCase({
                            title: 'skip',
                            annotations: {},
                            controls: {},
                            definitionLocations: [ { kind: 'unknown' } ],
                            reason: 'selection only'
                        })
                    ]
                })
            );
            const prepared = await prepare(
                plan,
                {
                    projectConfigPath: 'tsconfig.json',
                    compiler: {
                        kind: 'matrix',
                        compilers: [
                            { kind: 'local' },
                            { kind: 'package', specifier: 'compiler-alias', version: '7.1.0-beta' }
                        ]
                    }
                },
                { projectRoot: root, signal: scope.signal, expandVariants: null }
            );
            scope.cleanup(async function () {
                await prepared.dispose();
            });
            scope.assert.equal(prepared.testPlan.cases.length, 1);
            await cp(installed, join(root, 'node_modules', 'other-compiler'), { recursive: true });
            await symlink(`${dirname(installed)}/@typescript`, join(root, 'node_modules', '@typescript'), 'dir');
            await scope.assert.rejects(
                async function () {
                    return prepare(
                        plan,
                        {
                            projectConfigPath: 'tsconfig.json',
                            compiler: {
                                kind: 'matrix',
                                compilers: [
                                    { kind: 'local' },
                                    { kind: 'package', specifier: 'other-compiler', version: '7.1.0-beta' }
                                ]
                            }
                        },
                        { projectRoot: root, signal: scope.signal, expandVariants: null }
                    );
                },
                { message: /Conflicting compiler/u }
            );
            return scope.assert.collect();
        }
    )
]);
