import { suite, table, test } from '@overkill-dev/test';
import { snapshotRuntimeState } from '../../../test-support/history-cli-fixture.ts';
import {
    executeGit,
    executeRecordedTests,
    inLinkedWorktrees,
    listRecordedRuns,
    sharedStoreDirectory,
    writePassingProject,
    writeProjectWithPolicy
} from '../../../test-support/linked-worktree-project.ts';
import { executeOverkillCommand } from '../../../test-support/overkill-command-fixture.ts';
import {
    compareRuns,
    inspectCaseHistory,
    inspectRun,
    type CaseHistoryInspection
} from '../../../packages/run/run.entry-point.ts';

const caseId = { file: 'example.ts', suite: [], title: 'shared evidence', params: null };
const caseSelectors = [ '--scope', 'project', '--file', 'example.ts', '--title', 'shared evidence' ];

type RemovedOrigin = {
    readonly cwd: string;
    readonly runtimeStateDir: string;
    readonly removedId: string;
    readonly currentId: string;
};

type CaseHistoryScope =
    { readonly scope: 'checkout'; readonly projectRoot: string; } |
    { readonly scope: 'project'; };

function selectCheckout(projectRoot: string): CaseHistoryScope {
    return { scope: 'checkout', projectRoot };
}

function selectProject(): CaseHistoryScope {
    return { scope: 'project' };
}

function observedStatuses(inspection: CaseHistoryInspection): readonly string[] {
    if (inspection.kind === 'unavailable') {
        throw new Error('Expected recorded case history.');
    }
    return inspection.observations.map(function observedStatus(observation) {
        return observation.status;
    });
}

async function latestRunId(cwd: string): Promise<string> {
    const [ latest ] = await listRecordedRuns(cwd, 'checkout');
    if (latest === undefined) {
        throw new Error('Expected a recorded run.');
    }
    return latest.id;
}

async function afterRemovingOrigin<Result>(inspect: (origin: RemovedOrigin) => Promise<Result>): Promise<Result> {
    return await inLinkedWorktrees(async function ({ repository, linked }) {
        await writeProjectWithPolicy(linked, {});
        await executeRecordedTests(linked);
        const removedId = await latestRunId(linked);
        await writePassingProject(repository);
        await executeRecordedTests(repository);
        await executeGit([ 'worktree', 'remove', '--force', linked ], repository);
        return await inspect({
            cwd: repository,
            runtimeStateDir: await sharedStoreDirectory(repository),
            removedId,
            currentId: await latestRunId(repository)
        });
    });
}

export const testNode = suite('portable inspection', [
    test('inspects a run whose checkout was removed', async function (scope) {
        const inspection = await afterRemovingOrigin(async function ({ runtimeStateDir, removedId }) {
            return await inspectRun({ runtimeStateDir, runId: removedId });
        });
        scope.assert.partialDeepEqual<unknown, unknown>(inspection, {
            kind: 'detailed',
            status: 'completed',
            detailAvailability: 'available'
        });
        return scope.assert.collect();
    }),
    test('compares a run of a removed checkout with a current run', async function (scope) {
        const comparison = await afterRemovingOrigin(async function ({ runtimeStateDir, removedId, currentId }) {
            return await compareRuns({ runtimeStateDir, beforeId: removedId, afterId: currentId });
        });
        scope.assert.partialDeepEqual<unknown, unknown>(comparison, {
            kind: 'compared',
            newlyFailing: [],
            recovered: [ { before: { verdict: 'fail' }, after: { verdict: 'pass' } } ]
        });
        return scope.assert.collect();
    }),
    table({
        title: 'selects case history of a removed checkout by scope',
        cases: [
            { selected: 'checkout', select: selectCheckout, statuses: [ 'passed' ] },
            { selected: 'project', select: selectProject, statuses: [ 'passed', 'failed' ] }
        ],
        caseTitle({ selected }) {
            return selected;
        },
        async test(scope) {
            const { select, statuses } = scope.parameters;
            const observed = await afterRemovingOrigin(async function ({ cwd, runtimeStateDir }) {
                return observedStatuses(await inspectCaseHistory({ runtimeStateDir, caseId, ...select(cwd) }));
            });
            scope.assert.deepEqual(observed, statuses);
            return scope.assert.collect();
        }
    }),
    test('the command line reports the same evidence as the typed readers', async function (scope) {
        const outputs = await afterRemovingOrigin(async function ({ cwd, removedId, currentId }) {
            const [ show, history, compare ] = await Promise.all([
                executeOverkillCommand([ 'history', 'show', removedId ], { cwd }),
                executeOverkillCommand([ 'history', 'case', ...caseSelectors ], { cwd }),
                executeOverkillCommand([ 'history', 'compare', removedId, currentId ], { cwd })
            ]);
            return [
                show.stdout.includes(`Historical run ${removedId} (single) completed`),
                history.stdout.includes('Passed 1, failed 1'),
                compare.stdout.includes('Newly failing 0, recovered 1')
            ];
        });
        scope.assert.deepEqual(outputs, [ true, true, true ]);
        return scope.assert.collect();
    }),
    test('inspection leaves the shared store unchanged', async function (scope) {
        const [ before, after ] = await afterRemovingOrigin(async function (origin) {
            const { cwd, runtimeStateDir, removedId, currentId } = origin;
            const recorded = await snapshotRuntimeState(runtimeStateDir);
            await inspectRun({ runtimeStateDir, runId: removedId });
            await inspectCaseHistory({ runtimeStateDir, caseId, scope: 'project' });
            await compareRuns({ runtimeStateDir, beforeId: removedId, afterId: currentId });
            await executeOverkillCommand([ 'history', 'show', removedId ], { cwd });
            return [ recorded, await snapshotRuntimeState(runtimeStateDir) ] as const;
        });
        scope.assert.deepEqual(after, before);
        return scope.assert.collect();
    })
]);
