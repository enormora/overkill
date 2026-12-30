import { readdir, readFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { suite, test } from '@overkill-dev/test';
import { createTemporaryDirectoryResource, withResource } from '@overkill-dev/test/resources';
import {
    createTemporaryDirectoryResource as createDirectoryWithFiles,
    startResources
} from '../../../packages/resources/resources.entry-point.ts';

const scratch = createTemporaryDirectoryResource('scratch');

export const testNode = suite('temporary directory files', [
    test('writes nested text and binary files before the directory is used', async function (scope) {
        const directory = createDirectoryWithFiles('directory', {
            files: { 'source/index.js': 'export {};\n', 'data.bin': new Uint8Array([ 0, 255 ]) }
        });
        await using session = await startResources({ resources: { directory }, signal: scope.signal });
        const { path } = session.context.directory;
        const binary = await readFile(join(path, 'data.bin'));

        scope.assert.equal(await readFile(join(path, 'source', 'index.js'), 'utf8'), 'export {};\n');
        scope.assert.deepEqual(Array.from(binary), [ 0, 255 ]);

        return scope.assert.collect();
    }),
    test('provides an absolute path below a relative parent directory', async function (scope) {
        const directory = createDirectoryWithFiles('directory', { files: {}, parentDirectory: 'target' });
        await using session = await startResources({ resources: { directory }, signal: scope.signal });

        scope.assert.equal(dirname(session.context.directory.path), resolve('target'));

        return scope.assert.collect();
    }),
    test(
        'creates a missing parent directory and removes only its own directory',
        withResource(scratch, async function (scope) {
            const parentDirectory = join(scope.resources.scratch.path, 'missing', 'parent');
            const directory = createDirectoryWithFiles('directory', { files: { 'a.txt': '' }, parentDirectory });
            const session = await startResources({ resources: { directory }, signal: scope.signal });
            const { path } = session.context.directory;

            scope.assert.deepEqual(await readdir(parentDirectory), [ basename(path) ]);
            await session[Symbol.asyncDispose]();
            scope.assert.deepEqual(await readdir(parentDirectory), []);

            return scope.assert.collect();
        })
    ),
    test(
        'removes the directory when a file cannot be written',
        withResource(scratch, async function (scope) {
            const directory = createDirectoryWithFiles('directory', {
                files: { entry: '', 'entry/nested': '' },
                parentDirectory: scope.resources.scratch.path
            });

            await scope.assert.rejects(async function acquireConflictingFiles() {
                await startResources({ resources: { directory }, signal: scope.signal });
            }, { name: 'ResourceLifecycleError' });
            scope.assert.deepEqual(await readdir(scope.resources.scratch.path), []);

            return scope.assert.collect();
        })
    )
]);
