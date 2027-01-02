import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { suite, test } from '@overkill-dev/test';
import { inHistoryProject } from '../../../test-support/history-cli-fixture.ts';
import { writeFailingTest } from '../../../test-support/history-show-fixture.ts';
import {
    createLinkedWorktree,
    executeGit,
    readRecordedCheckout,
    recordRun
} from '../../../test-support/linked-worktree-project.ts';
import { executeOverkillCommand } from '../../../test-support/overkill-command-fixture.ts';
import { createProjectStoreAccess } from '../../../run/project-store.ts';

async function inspectSharedHistory(cwd: string, id: string, checkout: string): Promise<readonly unknown[]> {
    const selectors = [ '--file', 'example.ts', '--title', 'shared evidence' ];
    const [ list, project, local, evidence ] = await Promise.all([
        executeOverkillCommand([ 'history', 'list' ], { cwd }),
        executeOverkillCommand([ 'history', 'list', '--scope', 'project' ], { cwd }),
        executeOverkillCommand([ 'history', 'case', ...selectors ], { cwd }),
        executeOverkillCommand([ 'history', 'case', '--scope', 'project', ...selectors ], { cwd })
    ]);
    return [ list.stdout.includes(id), project.stdout.includes(id), local.code, evidence.stdout.includes(checkout) ];
}

export const testNode = suite('shared project store', [
    test('last-failed keeps another checkout’s failed cases out of selection', async function (scope) {
        const code = await inHistoryProject(async function (workspace) {
            const repository = join(workspace, 'repository');
            const linked = join(workspace, 'linked');
            await createLinkedWorktree(repository, linked);
            await recordRun(linked, false);
            await writeFailingTest(repository, [ 'shared evidence' ], 'complete');
            const run = await executeOverkillCommand([
                'run',
                '--profile',
                'unit',
                '--last-failed',
                'example.ts'
            ], { cwd: repository });
            return run.code;
        });
        scope.assert.equal(code, 0);
        return scope.assert.collect();
    }),
    test('project scope can inspect history from a removed checkout', async function (scope) {
        const observed = await inHistoryProject(async function (workspace) {
            const repository = join(workspace, 'repository');
            const linked = join(workspace, 'linked');
            await createLinkedWorktree(repository, linked);
            const id = await recordRun(linked, false);
            const checkout = await readRecordedCheckout(linked, id);
            await executeGit([ 'worktree', 'remove', '--force', linked ], repository);
            return await inspectSharedHistory(repository, id, checkout);
        });
        scope.assert.deepEqual(observed, [ false, true, 2, true ]);
        return scope.assert.collect();
    }),
    test('opens a recorded run from a nested directory in a linked worktree', async function (scope) {
        const output = await inHistoryProject(async function (workspace) {
            const repository = join(workspace, 'repository');
            const linked = join(workspace, 'linked');
            await createLinkedWorktree(repository, linked);
            const id = await recordRun(linked, true);
            const nested = join(repository, 'nested');
            await mkdir(nested);
            const inspection = await executeOverkillCommand([ 'history', 'show', id ], { cwd: nested });
            return inspection.stdout;
        });
        scope.assert.includes(output, 'shared evidence');
        return scope.assert.collect();
    }),
    test('retains coverage references in the store after removing the originating worktree', async function (scope) {
        const references = await inHistoryProject(async function (workspace) {
            const repository = join(workspace, 'repository');
            const linked = join(workspace, 'linked');
            await createLinkedWorktree(repository, linked);
            const id = await recordRun(linked, true);
            await executeGit([ 'worktree', 'remove', '--force', linked ], repository);
            const inspection = await executeOverkillCommand([ 'history', 'show', id, '--section', 'artifacts' ], {
                cwd: repository
            });
            return inspection.stdout;
        });
        scope.assert.match(references, /^ {2}runs\/[0-9A-Z]{26}\/coverage \(available\)$/mu);
        return scope.assert.collect();
    }),
    test('replays current code after removing the originating worktree', async function (scope) {
        const code = await inHistoryProject(async function (workspace) {
            const repository = join(workspace, 'repository');
            const linked = join(workspace, 'linked');
            await createLinkedWorktree(repository, linked);
            const id = await recordRun(linked, false);
            await executeGit([ 'worktree', 'remove', '--force', linked ], repository);
            const testFile = await writeFailingTest(repository, [ 'shared evidence' ], 'complete');
            const current = await readFile(testFile, 'utf8');
            await writeFile(testFile, current.replace('"actual"', '"expected"'));
            const replay = await executeOverkillCommand(
                [ 'replay', id, '--config', join(repository, 'overkill.config.js') ],
                { cwd: workspace }
            );
            return replay.code;
        });
        scope.assert.equal(code, 0);
        return scope.assert.collect();
    }),
    test('keeps a checkout identity when Git moves its worktree', async function (scope) {
        const ids = await inHistoryProject(async function (workspace) {
            const repository = join(workspace, 'repository');
            const linked = join(workspace, 'linked');
            const moved = join(workspace, 'moved');
            await createLinkedWorktree(repository, linked);
            const first = await readRecordedCheckout(linked, await recordRun(linked, false));
            await executeGit([ 'worktree', 'move', linked, moved ], repository);
            const second = await readRecordedCheckout(moved, await recordRun(moved, false));
            return [ first, second ] as const;
        });
        scope.assert.equal(ids[0], ids[1]);
        return scope.assert.collect();
    }),
    test('issues a fresh checkout identity when a worktree path is reused', async function (scope) {
        const ids = await inHistoryProject(async function (workspace) {
            const repository = join(workspace, 'repository');
            const linked = join(workspace, 'linked');
            await createLinkedWorktree(repository, linked);
            const first = await readRecordedCheckout(linked, await recordRun(linked, false));
            await executeGit([ 'worktree', 'remove', '--force', linked ], repository);
            await executeGit([ 'worktree', 'add', '--detach', linked ], repository);
            const second = await readRecordedCheckout(linked, await recordRun(linked, false));
            return [ first, second ] as const;
        });
        scope.assert.notEqual(ids[0], ids[1]);
        return scope.assert.collect();
    }),
    test('anchors an explicit local override at the nearest config', async function (scope) {
        const output = await inHistoryProject(async function (cwd) {
            const directory = join(cwd, 'nested');
            await mkdir(directory);
            await writeFile(
                join(cwd, 'overkill.config.js'),
                "export const config = { runtimeStateDir: 'local-state' };"
            );
            const store = createProjectStoreAccess(cwd, { runtimeStateDir: 'local-state' });
            await mkdir(join(await store.writeDirectory(), 'runs'), { recursive: true });
            await writeFile(join(cwd, 'local-state', 'runs', 'damaged.json'), '{');
            const inspection = await executeOverkillCommand([ 'history', 'show', 'damaged' ], { cwd: directory });
            return inspection.stderr;
        });
        scope.assert.includes(output, 'Cannot read run damaged: Corrupt run record: Expected property name');
        return scope.assert.collect();
    }),
    test('uses a distinct store for a nested project', async function (scope) {
        await inHistoryProject(async function (cwd) {
            await executeGit([ 'init' ], cwd);
            const nested = join(cwd, 'package');
            await mkdir(nested);
            const root = createProjectStoreAccess(cwd, { runtimeStateDir: null });
            const child = createProjectStoreAccess(cwd, { runtimeStateDir: null, storageProjectRoot: nested });
            scope.assert.notEqual(await root.readDirectory(), await child.readDirectory());
        });
        return scope.assert.collect();
    }),
    test('rejects a second namespace at the same custom location', async function (scope) {
        await inHistoryProject(async function (cwd) {
            const directory = join(cwd, 'shared');
            const first = createProjectStoreAccess(cwd, { runtimeStateDir: { directory, projectNamespace: 'first' } });
            const second = createProjectStoreAccess(cwd, {
                runtimeStateDir: { directory, projectNamespace: 'second' }
            });
            await first.writeDirectory();
            await scope.assert.rejects(second.readDirectory, {
                cause: { message: `Project namespace does not match the store at ${directory}` }
            });
        });
        return scope.assert.collect();
    })
]);
