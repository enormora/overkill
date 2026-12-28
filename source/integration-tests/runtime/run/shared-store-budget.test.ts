import { suite, table, test } from '@overkill-dev/test';
import {
    executeRecordedTests,
    executeRecordedTestsInChildProcess,
    inLinkedWorktrees,
    listRecordedRuns,
    writeFailingProject
} from '../../../test-support/linked-worktree-project.ts';
import {
    executeCheckoutOverkillBinary,
    executeOverkillCommand
} from '../../../test-support/overkill-command-fixture.ts';

const caseCount = 40;
const titles = Array.from({ length: caseCount }, function caseTitle(_value, index) {
    return `case ${index}`;
});
const roomForOneDetailedRun = { maxStoreBytes: 320_000 };
const processTimeoutMilliseconds = 60_000;
const roomForUnfinishedRun = { maxRunBytes: 130_000 };
const roomForNoRun = { maxRunBytes: 300 };

async function displaceOldestDetails(oldest: string, newest: string): Promise<void> {
    for (const cwd of [ oldest, newest ]) {
        await writeFailingProject(cwd, titles, {});
        await executeRecordedTests(cwd);
    }
    await writeFailingProject(newest, titles, roomForOneDetailedRun);
    await executeCheckoutOverkillBinary([ 'history', 'prune' ], { cwd: newest }, processTimeoutMilliseconds);
}

export const testNode = suite('shared store budget', [
    test('a lower store ceiling displaces the oldest details across worktrees', async function (scope) {
        const observed = await inLinkedWorktrees(async function ({ repository, linked }) {
            await displaceOldestDetails(repository, linked);
            const runs = await listRecordedRuns(repository, 'project');
            return runs.map(function describeRun({ status, replay }) {
                return [ status, replay ];
            });
        });
        scope.assert.deepEqual(observed, [ [ 'failed', 'available' ], [ 'failed', 'pruned' ] ]);
        return scope.assert.collect();
    }),
    test('displaced details keep their verdict and counts', async function (scope) {
        const output = await inLinkedWorktrees(async function ({ repository, linked }) {
            await displaceOldestDetails(repository, linked);
            const [ displaced ] = await listRecordedRuns(repository, 'checkout');
            const shown = await executeOverkillCommand([ 'history', 'show', displaced?.id ?? '' ], { cwd: linked });
            return shown.stdout;
        });
        scope.assert.match(output, /status=failed selected=40 completed=40 .* failed=40 .* detail=pruned/u);
        return scope.assert.collect();
    }),
    table({
        title: 'fails a run whose required evidence exceeds its budget',
        cases: [
            { limit: 'after observing its outcomes', history: roomForUnfinishedRun, observed: true },
            { limit: 'before running tests', history: roomForNoRun, observed: false }
        ],
        caseTitle({ limit }) {
            return limit;
        },
        async test(scope) {
            const { history, observed } = scope.parameters;
            const { code, stdout } = await inLinkedWorktrees(async function ({ repository }) {
                await writeFailingProject(repository, titles, history);
                return await executeRecordedTestsInChildProcess(repository);
            });
            scope.assert.deepEqual([ code, stdout.includes(`${caseCount} failed`) ], [ 2, observed ]);
            return scope.assert.collect();
        }
    })
]);
