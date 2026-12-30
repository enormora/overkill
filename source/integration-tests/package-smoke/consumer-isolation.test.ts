import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { join, resolve as resolvePath, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createProgram, ModuleKind } from 'typescript';
import { createTestFacade, suite, table, test } from '@overkill-dev/test';
import { captureRejectedError } from '../../test-support/captured-error.ts';
import { testWorkspace } from '../../test-support/test-workspace.ts';
import { consumerCompilerTypes, consumerTypeDiagnostics } from './support/consumer-types.ts';
import { sealConsumerDependencies } from './support/consumer-resolution-boundary.ts';
import { consumerEnvironment, importConsumerDependency } from './support/consumer-environment.ts';

const ancestorConsumer = createTestFacade({ resources: { workspace: testWorkspace } });

async function createAncestorInstallation(directory: string, specifier: string): Promise<string> {
    const dependency = join(directory, 'node_modules', specifier);
    await mkdir(dependency, { recursive: true });
    await writeFile(
        join(dependency, 'package.json'),
        JSON.stringify({ name: specifier, type: 'module', exports: './index.js' })
    );
    await writeFile(join(dependency, 'index.js'), 'export const ancestor = true;');
    const consumer = join(directory, 'consumer');
    await mkdir(consumer);
    return consumer;
}

export const testNode = suite('Packed consumer isolation', [
    test('hosts tests with the repository npm installation', async function (scope) {
        const framework = await realpath(fileURLToPath(import.meta.resolve('@overkill-dev/test')));
        const installation = await realpath(
            fileURLToPath(new URL('../../../node_modules/@overkill-dev/test/', import.meta.url))
        );
        scope.assert.true(framework.startsWith(`${installation}${sep}`));
        return scope.assert.collect();
    }),
    table({
        title: 'rejects dependencies found only in ancestor installations',
        cases: [
            {
                specifier: '@overkill-dev/test',
                message: 'Consumer resolved an uninstalled Overkill dependency: @overkill-dev/test'
            },
            { specifier: 'zod/v4', message: 'Consumer resolved an uninstalled dependency: zod/v4' }
        ],
        caseTitle({ specifier }) {
            return specifier;
        },
        async test(scope) {
            const { specifier, message } = scope.parameters;
            const directory = await mkdtemp(join(resolvePath('target'), 'missing-package-consumer-'));
            scope.cleanup(async function removeConsumer() {
                await rm(directory, { recursive: true, force: true });
            });
            const failure = await captureRejectedError(async function importMissingDependency() {
                await importConsumerDependency(directory, specifier, consumerEnvironment(directory));
            });
            scope.assert.includes(failure?.message ?? '', message);
            return scope.assert.collect();
        }
    }),
    test('rejects declarations found only in an ancestor installation', async function (scope) {
        const directory = await mkdtemp(join(resolvePath('target'), 'missing-types-consumer-'));
        scope.cleanup(async function removeConsumer() {
            await rm(directory, { recursive: true, force: true });
        });
        await mkdir(join(directory, 'node_modules'));
        const file = join(directory, 'consumer.mts');
        await writeFile(file, "import { suite } from '@overkill-dev/test'; suite('consumer', []);");
        const program = createProgram([ file ], {
            ...consumerCompilerTypes,
            module: ModuleKind.NodeNext,
            noEmit: true
        });
        const failure = await captureRejectedError(async function rejectAncestorTypes() {
            await consumerTypeDiagnostics(program, directory);
        });
        scope.assert.includes(failure?.message ?? '', 'TypeScript resolved an uninstalled declaration: ');
        return scope.assert.collect();
    }),
    ancestorConsumer.table({
        title: 'blocks ancestor fallback after a child clears Node options',
        cases: [ 'ancestor-only', '@ancestor/only' ],
        caseTitle: String,
        async test(scope) {
            const consumer = await createAncestorInstallation(scope.resources.workspace, scope.parameters);
            await importConsumerDependency(consumer, scope.parameters, { NODE_OPTIONS: '' });
            await sealConsumerDependencies(consumer);
            const failure = await captureRejectedError(async function importBlockedAncestor() {
                await importConsumerDependency(consumer, scope.parameters, { NODE_OPTIONS: '' });
            });
            scope.assert.includes(failure?.message ?? '', 'ERR_PACKAGE_PATH_NOT_EXPORTED');
            return scope.assert.collect();
        }
    })
]);
