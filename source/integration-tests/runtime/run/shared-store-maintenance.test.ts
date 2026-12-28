import { appendFile, rm, truncate } from 'node:fs/promises';
import { join } from 'node:path';
import { suite, table, test } from '@overkill-dev/test';
import { createProjectStoreAccess } from '../../../run/project-store.ts';
import {
    executeRecordedTests,
    inLinkedWorktrees,
    recordRun,
    writeProjectWithPolicy
} from '../../../test-support/linked-worktree-project.ts';
import { executeOverkillCommand } from '../../../test-support/overkill-command-fixture.ts';

async function sharedStoreDirectory(cwd: string): Promise<string> {
    return await createProjectStoreAccess(cwd, { runtimeStateDir: null }).readDirectory();
}

export const testNode = suite('shared store maintenance', [
    table({
        title: 'rebuilds a lost history index and records again',
        cases: [
            { state: 'deleted', damage: rm },
            { state: 'truncated', damage: truncate }
        ],
        caseTitle({ state }) {
            return state;
        },
        async test(scope) {
            const { damage } = scope.parameters;
            const observed = await inLinkedWorktrees(async function ({ repository, linked }) {
                const id = await recordRun(repository, false);
                await damage(join(await sharedStoreDirectory(repository), 'history/index.json'));
                await writeProjectWithPolicy(linked, {});
                const repaired = await executeOverkillCommand([ 'history', 'compact' ], { cwd: linked });
                const recorded = await executeRecordedTests(linked);
                const listed = await executeOverkillCommand([ 'history', 'list', '--scope', 'project' ], {
                    cwd: linked
                });
                return [ repaired.code, recorded.code, listed.stdout.includes(id) ];
            });
            scope.assert.deepEqual(observed, [ 0, 1, true ]);
            return scope.assert.collect();
        }
    }),
    test('keeps reporting a run record that changed outside the store', async function (scope) {
        const output = await inLinkedWorktrees(async function ({ repository }) {
            const id = await recordRun(repository, false);
            await appendFile(join(await sharedStoreDirectory(repository), 'runs', `${id}.json`), ' ');
            await executeOverkillCommand([ 'history', 'compact' ], { cwd: repository });
            const pruned = await executeOverkillCommand([ 'history', 'prune' ], { cwd: repository });
            return pruned.stderr;
        });
        scope.assert.match(output, /accounting differs from stored evidence: runs/u);
        return scope.assert.collect();
    })
]);
