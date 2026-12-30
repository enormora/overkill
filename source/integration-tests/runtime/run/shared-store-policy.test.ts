import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { suite, test, type TestScope } from '@overkill-dev/test';
import { defaultHistoryPolicy } from '../../../config/history-policy.ts';
import { createNodeHistoryStorage } from '../../../run/node-history-storage.ts';
import { snapshotRuntimeState } from '../../../test-support/history-cli-fixture.ts';
import { completedHistoryRecord } from '../../../test-support/history-record-fixture.ts';
import {
    executeRecordedTests,
    executeRecordedTestsInChildProcess,
    inLinkedWorktrees,
    listRecordedRuns,
    sharedStoreDirectory,
    writeProjectWithPolicy
} from '../../../test-support/linked-worktree-project.ts';
import { executeOverkillCommand } from '../../../test-support/overkill-command-fixture.ts';

const changedPolicy = { detailedRunLimit: 3 };

async function sharedLedgerFile(cwd: string): Promise<string> {
    return join(await sharedStoreDirectory(cwd), 'storage-admission/ledger.json');
}

async function leaveHistoryCommitIncomplete(cwd: string): Promise<void> {
    const directory = await sharedStoreDirectory(cwd);
    const now = new Date();
    const record = { ...completedHistoryRecord('incomplete'), startedAt: now.toISOString() };
    await createNodeHistoryStorage(directory, defaultHistoryPolicy).write(
        join(directory, 'runs/incomplete.json'),
        JSON.stringify(record)
    );
}

async function recordThenChangePolicy(repository: string, linked: string): Promise<void> {
    await writeProjectWithPolicy(repository, {});
    await executeRecordedTests(repository);
    await writeProjectWithPolicy(linked, changedPolicy);
}

export const testNode = suite('shared store policy', [
    test('refuses to run tests under a policy that conflicts with another worktree', async function (scope) {
        const observed = await inLinkedWorktrees(async function ({ repository, linked }) {
            await recordThenChangePolicy(repository, linked);
            const { code, stdout } = await executeRecordedTestsInChildProcess(linked);
            return [ code, stdout.includes('shared evidence') ];
        });
        scope.assert.deepEqual(observed, [ 2, false ]);
        return scope.assert.collect();
    }),
    test('tells a conflicting run how to adopt its policy', async function (scope: TestScope) {
        const refused = await inLinkedWorktrees(async function ({ repository, linked }) {
            await recordThenChangePolicy(repository, linked);
            return await executeRecordedTestsInChildProcess(linked);
        });
        const failure = refused.stderr.split('\n').find(function isPersistenceFailure(line) {
            return line.includes('Failed to persist run record during start: ');
        });
        scope.require.defined(failure);
        scope.assert.true(failure.endsWith(
            ' Project store retention policy differs from the requested policy. Run overkill history prune.'
        ));
        return scope.assert.collect();
    }),
    test('announces the adoption of a changed policy in a preview', async function (scope) {
        const output = await inLinkedWorktrees(async function ({ repository, linked }) {
            await recordThenChangePolicy(repository, linked);
            const preview = await executeOverkillCommand([ 'history', 'prune', '--dry-run' ], { cwd: linked });
            return preview.stdout + preview.stderr;
        });
        scope.assert.includes(output, 'will adopt the configured shared-store policy');
        return scope.assert.collect();
    }),
    test('previews a changed policy without changing the store', async function (scope) {
        const [ before, after ] = await inLinkedWorktrees(async function ({ repository, linked }) {
            await recordThenChangePolicy(repository, linked);
            const directory = await sharedStoreDirectory(linked);
            const recorded = await snapshotRuntimeState(directory);
            await executeOverkillCommand([ 'history', 'prune', '--dry-run' ], { cwd: linked });
            return [ recorded, await snapshotRuntimeState(directory) ] as const;
        });
        scope.assert.deepEqual(after, before);
        return scope.assert.collect();
    }),
    test('holds every worktree to an adopted policy', async function (scope) {
        const codes = await inLinkedWorktrees(async function ({ repository, linked }) {
            await recordThenChangePolicy(repository, linked);
            const adopted = await executeOverkillCommand([ 'history', 'prune' ], { cwd: linked });
            const current = await executeRecordedTests(linked);
            const outdated = await executeRecordedTests(repository);
            return [ adopted.code, current.code, outdated.code ];
        });
        scope.assert.deepEqual(codes, [ 0, 1, 2 ]);
        return scope.assert.collect();
    }),
    test('clearing under a conflicting policy keeps the evidence of other worktrees', async function (scope) {
        const observed = await inLinkedWorktrees(async function ({ repository, linked }) {
            await recordThenChangePolicy(repository, linked);
            const cleared = await executeOverkillCommand([ 'history', 'clear', '--yes' ], { cwd: linked });
            const [ retained ] = await listRecordedRuns(repository, 'project');
            return [ cleared.code, retained?.replay ];
        });
        scope.assert.deepEqual(observed, [ 2, 'available' ]);
        return scope.assert.collect();
    }),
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
