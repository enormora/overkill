import { writeFile, mkdir, symlink, unlink, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { table, type TestScope, suite, test } from '@overkill-dev/test';

import { frozenTypeProject } from '../../../../test-support/frozen-type-project.ts';
import { observeProjectInputs, type FrozenInputs } from '../../../../packages/type-test/frozen-inputs.ts';
import {
    createProjectInputVerifier,
    readSourceFingerprint,
    verifyProjectEvidence,
    verifyProjectInputs
} from '../../../../packages/type-test/project-input-verifier.ts';
import {
    loadProject,
    disposeProject,
    type FrozenProject
} from '../../../../packages/type-test/frozen-project.ts';
import { projectSourceAnalysis } from '../../../../packages/type-test/project-source-analysis.ts';
import { openProjectVerification } from '../../../../packages/type-test/project-verification-worker.ts';
import { originalSourceFile } from '../../../../packages/type-test/source-analysis.ts';

const projectFiles = {
    'tsconfig.json': '{"extends":"./base.json","files":["case.ts"]}',
    'base.json': JSON.stringify({
        compilerOptions: { strict: true, types: [], noLib: true, paths: { '@fixture/value': [ './value.d.ts' ] } }
    }),
    'case.ts': "import type { Value } from '@fixture/value'; export type Result = Value;",
    'value.d.ts': 'export type Value = string;'
};
async function linkedProject(cleanup: TestScope['cleanup'], signal: AbortSignal): Promise<{
    readonly directory: string;
    readonly alias: string;
    readonly frozen: FrozenProject;
}> {
    const directory = await frozenTypeProject(cleanup, {
        'original/tsconfig.json': '{"compilerOptions":{"types":[],"noLib":true},"files":["case.ts"]}',
        'original/case.ts': 'export type Value = string;',
        'replacement/tsconfig.json': '{"compilerOptions":{"types":[],"noLib":true},"files":["case.ts"]}',
        'replacement/case.ts': 'export type Value = string;'
    });
    const alias = join(directory, 'alias');
    await symlink(join(directory, 'original'), alias, 'dir');
    const frozen = await loadProject(
        join(alias, 'tsconfig.json'),
        {
            kind: 'package',
            specifier: 'typescript-beta',
            version: '7.1.0-beta'
        },
        process.cwd(),
        signal
    );
    cleanup(async function () {
        await disposeProject(frozen);
    });
    return { directory, alias, frozen };
}

type LargeObservation = {
    readonly directory: string;
    readonly paths: readonly string[];
    readonly inputs: FrozenInputs;
};

const sourcePadding = ' '.repeat(4096);

function observeSourceFiles(paths: readonly string[], signal: AbortSignal): FrozenInputs {
    const observed = observeProjectInputs();
    for (const path of paths) {
        observed.fs.readFile(path);
    }
    observed.captureRealPaths(paths, signal);
    return observed.snapshot();
}

async function observeLargeProject(cleanup: TestScope['cleanup'], signal: AbortSignal): Promise<LargeObservation> {
    const original = `${sourcePadding}export type Value = string;`;
    const filenames = Array.from({ length: 528 }, function sourceFile(_item, index) {
        return `${index % 2 === 0 ? 'even' : 'odd'}/source-${index}.ts`;
    });
    const files = Object.fromEntries(filenames.map(function fixture(name) {
        return [ name, original ];
    }));
    const directory = await frozenTypeProject(cleanup, files);
    const paths = filenames.map(function sourcePath(name) {
        return join(directory, name);
    });
    return { directory, paths, inputs: observeSourceFiles(paths, signal) };
}

export const testNode = suite('frozen compiler inputs', [
    test('invalidates inputs when an observed read changes and then reverts', async function (scope) {
        const directory = await frozenTypeProject(scope.cleanup, { 'case.ts': 'export type Value = string;' });
        const path = join(directory, 'case.ts');
        const observed = observeProjectInputs();
        observed.fs.readFile(path);
        await writeFile(path, 'export type Value = number;');
        observed.fs.readFile(path);
        await writeFile(path, 'export type Value = string;');
        scope.assert.throws(observed.snapshot, { message: /input changed/u });
        return scope.assert.collect();
    }),
    test('verifies the compiler text when invalid UTF-8 bytes decode identically', async function (scope) {
        const path = join(await frozenTypeProject(scope.cleanup, { 'case.ts': '' }), 'case.ts');
        const observed = observeProjectInputs();
        await writeFile(path, Buffer.concat([ Buffer.from(sourcePadding), Buffer.from([ 0xFF ]) ]));
        observed.fs.readFile(path);
        const verifyInputs = createProjectInputVerifier(observed.snapshot());
        const expected = verifyInputs(scope.signal).get(path);
        await writeFile(path, Buffer.concat([ Buffer.from(sourcePadding), Buffer.from([ 0xFE ]) ]));
        scope.assert.equal(verifyInputs(scope.signal).get(path), expected);
        scope.assert.equal(await readSourceFingerprint(path), expected);
        return scope.assert.collect();
    }),
    test('detects an observed path replaced by a symlink to identical bytes', async function (scope) {
        const directory = await frozenTypeProject(scope.cleanup, {
            'case.ts': projectFiles['value.d.ts'],
            'copy.ts': projectFiles['value.d.ts'],
            'first.ts': projectFiles['value.d.ts'],
            'second.ts': projectFiles['value.d.ts']
        });
        const path = join(directory, 'case.ts');
        const observed = observeProjectInputs();
        observed.captureRealPaths([
            path,
            join(directory, 'copy.ts'),
            join(directory, 'first.ts'),
            join(directory, 'second.ts')
        ], scope.signal);
        const verifyInputs = createProjectInputVerifier(observed.snapshot());
        verifyInputs(scope.signal);
        await unlink(path);
        await symlink(join(directory, 'copy.ts'), path, 'file');
        scope.assert.throws(function rejectChangedLink() {
            verifyInputs(scope.signal);
        }, { message: /input changed.*case\.ts/u });
        return scope.assert.collect();
    }),
    test('rechecks every observed input when cached project verification runs again', async function (scope) {
        const { directory, paths, inputs } = await observeLargeProject(scope.cleanup, scope.signal);
        const verification = await openProjectVerification(inputs);
        scope.cleanup(verification.close);
        const fingerprints = await verification.verify(scope.signal);
        const first = join(directory, 'even/source-0.ts');
        const second = join(directory, 'odd/source-1.ts');
        scope.assert.deepEqual(
            [ fingerprints.size, fingerprints.get(first) ],
            [ paths.length, fingerprints.get(second) ]
        );
        await writeFile(second, `${sourcePadding}export type Value = number;`);
        await scope.assert.rejects(async function detectChangedBytes() {
            return await verification.verify(scope.signal);
        }, { message: /input changed.*source-1\.ts/u });
        return scope.assert.collect();
    }),
    test('matches canonical callback paths and detects changed project links', async function (scope) {
        const { directory, alias, frozen } = await linkedProject(scope.cleanup, scope.signal);
        const file = await originalSourceFile(
            projectSourceAnalysis(frozen),
            await realpath(join(directory, 'original/case.ts'))
        );
        scope.assert.equal(file?.fileName, join(alias, 'case.ts'));
        verifyProjectInputs(frozen.inputs, scope.signal);
        await unlink(alias);
        await symlink(join(directory, 'replacement'), alias, 'dir');
        scope.assert.throws(function () {
            verifyProjectInputs(frozen.inputs, scope.signal);
        }, { message: /input changed/u });
        return scope.assert.collect();
    }),
    table({
        title: 'detects changes to frozen inputs',
        cases: [ 'value.d.ts', 'base.json' ] as const,
        caseTitle(file) {
            return file;
        },
        async test(scope) {
            const directory = await frozenTypeProject(scope.cleanup, projectFiles);
            const frozen = await loadProject(
                join(directory, 'tsconfig.json'),
                {
                    kind: 'package',
                    specifier: 'typescript-beta',
                    version: '7.1.0-beta'
                },
                process.cwd(),
                scope.signal
            );
            scope.cleanup(async function () {
                await disposeProject(frozen);
            });
            const recorded = structuredClone(frozen.inputs);
            const evidence = {
                projectConfigPath: frozen.projectConfigPath,
                projectFingerprint: frozen.projectFingerprint,
                sources: [],
                readInputs() {
                    return recorded;
                }
            };
            await verifyProjectEvidence(evidence, scope.signal);
            scope.assert.true(recorded.files.some(function isObserved(input) {
                return input.path === join(directory, scope.parameters);
            }));
            await writeFile(join(directory, scope.parameters), `${projectFiles[scope.parameters]}\n`);
            await scope.assert.rejects(async function verifyChangedInputs() {
                await verifyProjectEvidence(evidence, scope.signal);
            }, { message: /input changed/u });
            return scope.assert.collect();
        }
    }),
    test('detects changes to automatic type discovery', async function (scope) {
        const directory = await frozenTypeProject(scope.cleanup, {
            'tsconfig.json': '{"compilerOptions":{"noLib":true,"types":["*"]},"files":["case.ts"]}',
            'case.ts': 'export type Value = string;',
            'node_modules/@types/.keep': ''
        });
        const types = join(directory, 'node_modules', '@types');
        const frozen = await loadProject(
            join(directory, 'tsconfig.json'),
            {
                kind: 'package',
                specifier: 'typescript-beta',
                version: '7.1.0-beta'
            },
            process.cwd(),
            scope.signal
        );
        scope.cleanup(async function () {
            await disposeProject(frozen);
        });
        scope.assert.true(frozen.inputs.directoryEntries.some(function (entry) {
            return entry.path === types;
        }));
        verifyProjectInputs(frozen.inputs, scope.signal);
        await mkdir(join(types, 'added'));
        await writeFile(join(types, 'added', 'index.d.ts'), 'declare const added: string;');
        scope.assert.throws(function () {
            verifyProjectInputs(frozen.inputs, scope.signal);
        }, { message: /input changed/u });
        return scope.assert.collect();
    }),
    test('preserves the source location of compiler option diagnostics', async function (scope) {
        const directory = await frozenTypeProject(scope.cleanup, {
            'tsconfig.json': '{"compilerOptions":{"types":[],"baseUrl":"."},"files":["case.ts"]}',
            'case.ts': 'export type Value = string;'
        });
        const configPath = join(directory, 'tsconfig.json');
        const frozen = await loadProject(
            configPath,
            { kind: 'package', specifier: 'typescript-beta', version: '7.1.0-beta' },
            process.cwd(),
            scope.signal
        );
        scope.cleanup(async function () {
            await disposeProject(frozen);
        });
        const diagnostics = await frozen.program.getProgramDiagnostics();
        const removedOption = diagnostics.find(function isRemovedOption(diagnostic) {
            return diagnostic.code === 5102;
        });
        scope.assert.equal(removedOption?.fileName, configPath);
        scope.assert.equal(removedOption?.startPosition?.line, 0);
        return scope.assert.collect();
    }),
    test('detects newly created resolution candidates', async function (scope) {
        const directory = await frozenTypeProject(scope.cleanup, {
            'tsconfig.json': '{"compilerOptions":{"types":[],"noLib":true},"files":["case.ts"]}',
            'case.ts': "import type { Value } from './missing.js'; export type Result = Value;"
        });
        const frozen = await loadProject(
            join(directory, 'tsconfig.json'),
            {
                kind: 'package',
                specifier: 'typescript-beta',
                version: '7.1.0-beta'
            },
            process.cwd(),
            scope.signal
        );
        scope.cleanup(async function () {
            await disposeProject(frozen);
        });
        verifyProjectInputs(frozen.inputs, scope.signal);
        await writeFile(join(directory, 'missing.ts'), 'export type Value = string;');
        scope.assert.throws(function () {
            verifyProjectInputs(frozen.inputs, scope.signal);
        }, { message: /input changed/u });
        return scope.assert.collect();
    })
]);
