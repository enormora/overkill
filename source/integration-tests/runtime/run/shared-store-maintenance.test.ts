import { appendFile, rm, truncate } from 'node:fs/promises';
import { join } from 'node:path';
import { suite, table, test } from '@overkill-dev/test';
import { defaultHistoryPolicy } from '../../../config/history-policy.ts';
import { createNodeStorageAdmission } from '../../../run/storage-admission.ts';
import {
    executeRecordedTests,
    inLinkedWorktrees,
    listRecordedRuns,
    recordRun,
    sharedStoreDirectory,
    writeProjectWithPolicy
} from '../../../test-support/linked-worktree-project.ts';
import { executeOverkillCommand } from '../../../test-support/overkill-command-fixture.ts';
import { duringUnfinishedRun, killRunBeforeCompletion } from '../../../test-support/unfinished-run.ts';

const reusableInputs = [ 'witnesses/retained.json', 'corpus/retained/index.json' ] as const;
const explicitPruning = { automaticMaintenanceBudgetMilliseconds: 0, detailedRunLimit: 1 };

export const testNode = suite('shared store maintenance', [
    test('pruning from one worktree applies retention to runs of another', async function (scope) {
        const availability = await inLinkedWorktrees(async function ({ repository, linked }) {
            await writeProjectWithPolicy(repository, explicitPruning);
            await writeProjectWithPolicy(linked, explicitPruning);
            await executeRecordedTests(repository);
            await executeRecordedTests(linked);
            const [ before ] = await listRecordedRuns(repository, 'checkout');
            await executeOverkillCommand([ 'history', 'prune' ], { cwd: linked });
            const [ after ] = await listRecordedRuns(repository, 'checkout');
            return [ before?.replay, after?.replay ];
        });
        scope.assert.deepEqual(availability, [ 'available', 'pruned' ]);
        return scope.assert.collect();
    }),
    table({
        title: 'rejects maintenance while another worktree runs tests',
        cases: [ [ 'prune' ], [ 'compact' ], [ 'clear', '--yes' ] ],
        caseTitle([ command = '' ]) {
            return command;
        },
        async test(scope) {
            const maintenance = scope.parameters;
            const rejected = await inLinkedWorktrees(async function ({ repository, linked }) {
                await writeProjectWithPolicy(linked, {});
                return await duringUnfinishedRun(repository, async function maintainFromOtherWorktree() {
                    return await executeOverkillCommand([ 'history', ...maintenance ], { cwd: linked });
                });
            });
            scope.assert.deepEqual(
                [ rejected.code, rejected.stderr.includes('Persisted runs are active') ],
                [ 2, true ]
            );
            return scope.assert.collect();
        }
    }),
    test('a killed run does not stop another worktree from recording', async function (scope) {
        const observed = await inLinkedWorktrees(async function ({ repository, linked }) {
            await killRunBeforeCompletion(repository);
            await writeProjectWithPolicy(linked, {});
            const recorded = await executeRecordedTests(linked);
            const [ listed ] = await listRecordedRuns(linked, 'checkout');
            return [ recorded.code, listed?.status ];
        });
        scope.assert.deepEqual(observed, [ 1, 'failed' ]);
        return scope.assert.collect();
    }),
    test('another worktree repairs and inspects a killed run', async function (scope) {
        const observed = await inLinkedWorktrees(async function ({ repository, linked }) {
            const id = await killRunBeforeCompletion(repository);
            await writeProjectWithPolicy(linked, {});
            const repaired = await executeOverkillCommand([ 'history', 'compact' ], { cwd: linked });
            const [ listed ] = await listRecordedRuns(linked, 'project');
            const shown = await executeOverkillCommand([ 'history', 'show', id ], { cwd: linked });
            return [ repaired.code, listed?.id === id, listed?.status, shown.code ];
        });
        scope.assert.deepEqual(observed, [ 0, true, 'interrupted', 0 ]);
        return scope.assert.collect();
    }),
    test('clearing history keeps witnesses and corpus entries', async function (scope) {
        const retained = await inLinkedWorktrees(async function ({ repository, linked }) {
            await recordRun(repository, false);
            const directory = await sharedStoreDirectory(repository);
            const store = createNodeStorageAdmission(directory, defaultHistoryPolicy, null);
            for (const input of reusableInputs) {
                await store.writeShared(join(directory, input), input);
            }
            await writeProjectWithPolicy(linked, {});
            await executeOverkillCommand([ 'history', 'clear', '--yes' ], { cwd: linked });
            const contents = await Promise.all(reusableInputs.map(async function readInput(input) {
                return await store.read(join(directory, input));
            }));
            return { contents, runs: await listRecordedRuns(repository, 'project') };
        });
        scope.assert.deepEqual(retained, { contents: reusableInputs, runs: [] });
        return scope.assert.collect();
    }),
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
        scope.assert.includes(output, 'accounting differs from stored evidence: runs');
        return scope.assert.collect();
    })
]);
