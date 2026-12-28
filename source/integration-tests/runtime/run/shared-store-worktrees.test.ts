import { copyFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { suite, table, test } from '@overkill-dev/test';
import type { ProjectHistoryPolicy } from '../../../config/history-policy.ts';
import {
    executeRecordedTests,
    executeRecordedTestsInChildProcess,
    inLinkedWorktrees,
    listRecordedRuns,
    writePassingProject,
    writeProjectWithPolicy
} from '../../../test-support/linked-worktree-project.ts';
import { executeOverkillCommand } from '../../../test-support/overkill-command-fixture.ts';
import { createHistory, loadConfig } from '../../../packages/run/run.entry-point.ts';

type RecordedRun = Awaited<ReturnType<typeof listRecordedRuns>>[number];

function runId(run: RecordedRun): string {
    return run.id;
}

async function recordConcurrently(worktrees: readonly string[]): Promise<void> {
    await Promise.all(worktrees.map(async function recordWorktree(cwd) {
        await writeProjectWithPolicy(cwd, {});
        await executeRecordedTestsInChildProcess(cwd);
    }));
}

async function recordNestedProjects(
    repository: string,
    history: ProjectHistoryPolicy
): Promise<readonly [string, string]> {
    const projects = [ join(repository, 'first'), join(repository, 'second') ] as const;
    for (const project of projects) {
        await mkdir(project);
        await writeProjectWithPolicy(project, history);
        await executeRecordedTests(project);
    }
    return projects;
}

const explicitPruning = { automaticMaintenanceBudgetMilliseconds: 0, detailedRunLimit: 1 };

async function recordNestedProjectsTwice(repository: string): Promise<readonly [string, string]> {
    const projects = await recordNestedProjects(repository, explicitPruning);
    for (const project of projects) {
        await executeRecordedTests(project);
    }
    return projects;
}

async function listDetailAvailability(cwd: string): Promise<readonly string[]> {
    const runs = await listRecordedRuns(cwd, 'project');
    return runs.map(function detailAvailability(run) {
        return run.replay;
    });
}

export const testNode = suite('shared store worktrees', [
    test('collects the runs of worktrees that record at the same time', async function (scope) {
        const { project, checkouts } = await inLinkedWorktrees(async function ({ repository, linked }) {
            await recordConcurrently([ repository, linked ]);
            const [ first, second ] = await Promise.all([
                listRecordedRuns(repository, 'checkout'),
                listRecordedRuns(linked, 'checkout')
            ]);
            return { project: await listRecordedRuns(repository, 'project'), checkouts: [ first, second ] };
        });
        scope.assert.deepEqual(
            {
                perCheckout: checkouts.map(function countRuns(runs) {
                    return runs.length;
                }),
                shared: new Set(project.map(runId))
            },
            { perCheckout: [ 1, 1 ], shared: new Set(checkouts.flat().map(runId)) }
        );
        return scope.assert.collect();
    }),
    test('accounts for everything that concurrent worktrees record', async function (scope) {
        const pruned = await inLinkedWorktrees(async function ({ repository, linked }) {
            await recordConcurrently([ repository, linked ]);
            return await executeOverkillCommand([ 'history', 'prune' ], { cwd: repository });
        });
        scope.assert.equal(pruned.code, 0);
        return scope.assert.collect();
    }),
    test('a run started in a subdirectory belongs to the project of its config', async function (scope) {
        const listed = await inLinkedWorktrees(async function ({ repository, linked }) {
            await writeProjectWithPolicy(repository, {});
            const nested = join(repository, 'nested');
            await mkdir(nested);
            await copyFile(join(repository, 'example.ts'), join(nested, 'example.ts'));
            await executeRecordedTests(nested);
            return await listRecordedRuns(linked, 'project');
        });
        scope.assert.deepEqual(
            listed.map(function describeRun(run) {
                return run.status;
            }),
            [ 'failed' ]
        );
        return scope.assert.collect();
    }),
    test('a pass in one worktree leaves the failure of another selected', async function (scope) {
        const rerun = await inLinkedWorktrees(async function ({ repository, linked }) {
            await writeProjectWithPolicy(repository, {});
            await executeRecordedTests(repository);
            await writePassingProject(linked);
            await executeRecordedTests(linked);
            return await executeOverkillCommand([ 'run', '--profile', 'unit', '--last-failed', 'example.ts' ], {
                cwd: repository
            });
        });
        scope.assert.equal(rerun.code, 1);
        return scope.assert.collect();
    }),
    test('lists only the runs of the selected nested project', async function (scope) {
        const { fromCli, fromApi } = await inLinkedWorktrees(async function ({ repository }) {
            const [ first, second ] = await recordNestedProjects(repository, {});
            const config = await loadConfig({ cwd: second, configPath: null });
            const summaries = await createHistory({ projectRoot: second, config }).list('project');
            return {
                fromCli: [ await listRecordedRuns(first, 'project'), await listRecordedRuns(second, 'project') ],
                fromApi: summaries
            };
        });
        const [ firstRuns = [], secondRuns = [] ] = fromCli;
        scope.assert.deepEqual(
            {
                counts: [ firstRuns.length, secondRuns.length ],
                shared: firstRuns.map(runId).includes(secondRuns[0]?.id ?? ''),
                api: fromApi.map(function summaryId(summary) {
                    return summary.id;
                })
            },
            { counts: [ 1, 1 ], shared: false, api: secondRuns.map(runId) }
        );
        return scope.assert.collect();
    }),
    table({
        title: 'maintaining a nested project leaves its sibling unchanged',
        cases: [
            { command: 'prune', options: [], maintained: [ 'available', 'pruned' ] },
            { command: 'clear', options: [ '--yes' ], maintained: [] }
        ],
        caseTitle({ command }) {
            return command;
        },
        async test(scope) {
            const { command, options, maintained } = scope.parameters;
            const observed = await inLinkedWorktrees(async function ({ repository }) {
                const [ first, second ] = await recordNestedProjectsTwice(repository);
                await executeOverkillCommand([ 'history', command, ...options ], { cwd: first });
                return {
                    maintained: await listDetailAvailability(first),
                    sibling: await listDetailAvailability(second)
                };
            });
            scope.assert.deepEqual(observed, { maintained, sibling: [ 'available', 'available' ] });
            return scope.assert.collect();
        }
    })
]);
