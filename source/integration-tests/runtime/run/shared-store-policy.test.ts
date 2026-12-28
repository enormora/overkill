import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { suite, test } from '@overkill-dev/test';
import { defaultHistoryPolicy } from '../../../config/history-policy.ts';
import { createNodeHistoryStorage } from '../../../run/node-history-storage.ts';
import { createProjectStoreAccess } from '../../../run/project-store.ts';
import { completedHistoryRecord } from '../../../test-support/history-record-fixture.ts';
import {
    executeRecordedTests,
    inLinkedWorktrees,
    writeProjectWithPolicy
} from '../../../test-support/linked-worktree-project.ts';
import { executeOverkillCommand } from '../../../test-support/overkill-command-fixture.ts';

const changedPolicy = { detailedRunLimit: 3 };

async function sharedLedgerFile(cwd: string): Promise<string> {
    const directory = await createProjectStoreAccess(cwd, { runtimeStateDir: null }).readDirectory();
    return join(directory, 'storage-admission/ledger.json');
}

async function leaveHistoryCommitIncomplete(cwd: string): Promise<void> {
    const directory = await createProjectStoreAccess(cwd, { runtimeStateDir: null }).writeDirectory();
    const now = new Date();
    const record = { ...completedHistoryRecord('incomplete'), startedAt: now.toISOString() };
    await createNodeHistoryStorage(directory, defaultHistoryPolicy).write(
        join(directory, 'runs/incomplete.json'),
        JSON.stringify(record)
    );
}

export const testNode = suite('shared store policy', [
    test('adopts a changed policy after repairing an incomplete history commit', async function (scope) {
        const steps = await inLinkedWorktrees(async function ({ repository, linked }) {
            await writeProjectWithPolicy(repository, {});
            await executeRecordedTests(repository);
            await leaveHistoryCommitIncomplete(repository);
            await writeProjectWithPolicy(linked, changedPolicy);
            const blocked = await executeOverkillCommand([ 'history', 'prune' ], { cwd: linked });
            const repaired = await executeOverkillCommand([ 'history', 'compact' ], { cwd: linked });
            const adopted = await executeOverkillCommand([ 'history', 'prune' ], { cwd: linked });
            return [ blocked.stderr.includes('history compact'), repaired.code, adopted.code ];
        });
        scope.assert.deepEqual(steps, [ true, 0, 0 ]);
        return scope.assert.collect();
    }),
    test('repairing under a changed policy keeps the recorded policy in force', async function (scope) {
        const codes = await inLinkedWorktrees(async function ({ repository, linked }) {
            await writeProjectWithPolicy(repository, {});
            await executeRecordedTests(repository);
            await writeProjectWithPolicy(linked, changedPolicy);
            const repaired = await executeOverkillCommand([ 'history', 'compact' ], { cwd: linked });
            const recorded = await executeRecordedTests(repository);
            const conflicting = await executeRecordedTests(linked);
            return [ repaired.code, recorded.code, conflicting.code ];
        });
        scope.assert.deepEqual(codes, [ 0, 1, 2 ]);
        return scope.assert.collect();
    }),
    test('repairs a store that predates recorded retention', async function (scope) {
        const repaired = await inLinkedWorktrees(async function ({ repository }) {
            await writeProjectWithPolicy(repository, {});
            await executeRecordedTests(repository);
            const file = await sharedLedgerFile(repository);
            const ledger = JSON.parse(await readFile(file, 'utf8')) as Readonly<Record<string, unknown>>;
            await writeFile(file, JSON.stringify({ ...ledger, retention: null }));
            return await executeOverkillCommand([ 'history', 'compact' ], { cwd: repository });
        });
        scope.assert.equal(repaired.code, 0);
        return scope.assert.collect();
    }),
    test('reports unreadable storage accounting as a history failure', async function (scope) {
        const repaired = await inLinkedWorktrees(async function ({ repository }) {
            await writeProjectWithPolicy(repository, {});
            await executeRecordedTests(repository);
            await writeFile(await sharedLedgerFile(repository), '{');
            return await executeOverkillCommand([ 'history', 'compact' ], { cwd: repository });
        });
        scope.assert.deepEqual([ repaired.code, repaired.stderr.includes('History operation failed') ], [ 2, true ]);
        return scope.assert.collect();
    })
]);
