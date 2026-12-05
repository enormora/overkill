import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type TestScope, suite, test } from '@overkill-dev/test';

import { inspectRun, HistoryReadError, normalizeConfig } from '../../../packages/run/run.entry-point.ts';
import { createMemoryHistoryStorage } from '../../../test-support/memory-history-storage.ts';
import { createHistoryAccess } from '../../../run/history-state-access.ts';

async function stateDirectory(cleanup: TestScope['cleanup']): Promise<string> {
    const directory = await mkdtemp(path.join(tmpdir(), 'overkill-history-access-'));
    cleanup(async function removeState() {
        await rm(directory, { recursive: true, force: true });
    });
    return directory;
}

async function readFailureReason(runtimeStateDir: string, runId: string): Promise<string | null> {
    try {
        await inspectRun({ runtimeStateDir, runId });
        return null;
    } catch (error: unknown) {
        if (error instanceof HistoryReadError) {
            return error.reason();
        }
        throw error;
    }
}

export const testNode = suite('retained history access', [
    test('distinguishes unreadable records from absent evidence', async function (scope) {
        const directory = await stateDirectory(scope.cleanup);
        const runs = path.join(directory, 'runs');
        await mkdir(runs);
        await Promise.all([
            mkdir(path.join(runs, 'directory.json')),
            writeFile(path.join(runs, 'invalid.json'), '{'),
            writeFile(path.join(runs, 'future.json'), '{"version":99}')
        ]);
        for (
            const [ runId, reason ] of [
                [ 'directory', 'corrupt' ],
                [ 'invalid', 'corrupt' ],
                [ 'future', 'unsupported' ]
            ] as const
        ) {
            scope.assert.equal(await readFailureReason(directory, runId), reason);
        }
        scope.assert.deepEqual(await inspectRun({ runtimeStateDir: directory, runId: 'missing' }), {
            kind: 'unavailable',
            runId: 'missing',
            reason: 'unavailable'
        });
        return scope.assert.collect();
    }),
    test('propagates filesystem failures instead of treating them as missing records', async function (scope) {
        const directory = await stateDirectory(scope.cleanup);
        await writeFile(path.join(directory, 'runs'), 'not a directory');
        await scope.assert.rejects(async function readBlockedRecord() {
            return await inspectRun({ runtimeStateDir: directory, runId: 'record' });
        }, { type: HistoryReadError, cause: { code: 'ENOTDIR' } });
        return scope.assert.collect();
    }),
    test('rejects missing ownership metadata before maintenance can proceed', async function (scope) {
        const directory = await stateDirectory(scope.cleanup);
        await mkdir(path.join(directory, '.overkill', 'active-runs'), { recursive: true });
        await writeFile(path.join(directory, '.overkill', 'active-runs', 'owner.json'), '{}');
        const access = createHistoryAccess(
            { projectRoot: directory, config: normalizeConfig({}) },
            createMemoryHistoryStorage
        );
        await scope.assert.rejects(async function verifyOwner() {
            await access.assertIdle();
        }, { name: 'ZodError' });
        return scope.assert.collect();
    })
]);
