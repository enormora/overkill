import { hash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { suite, test } from '@overkill-dev/test';

import { frozenTypeProject } from '../../../../test-support/frozen-type-project.ts';
import { verifyInstalledCompiler } from '../../../../packages/type-test/installed-compiler.ts';

export const testNode = suite('installed compiler evidence', [
    test('rejects changed compiler files after preparation', async function (scope) {
        const original = 'original compiler';
        const directory = await frozenTypeProject(scope.cleanup, { executable: original });
        const path = join(directory, 'executable');
        const compiler = {
            version: '7.1.1-rc',
            packageUrl: 'file:///compiler',
            files: [ { path, fingerprint: hash('sha256', original) } ],
            resolutions: []
        };
        await verifyInstalledCompiler(compiler, scope.signal);
        await writeFile(path, 'changed compiler');
        await scope.assert.rejects(async function verifyChangedCompiler() {
            await verifyInstalledCompiler(compiler, scope.signal);
        }, { message: /Compiler implementation changed after preparation/u });
        return scope.assert.collect();
    })
]);
