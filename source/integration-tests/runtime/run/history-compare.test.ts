import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { suite, test, type TestScope } from '@overkill-dev/test';
import { workIdentityKey } from '../../../engine/identity.ts';
import { compareRuns, inspectRun } from '../../../packages/run/run.entry-point.ts';
import { compactRunRecord } from '../../../run/compact-run-record.ts';
import {
    execute,
    inHistoryProject,
    markUnexpectedTestImport,
    snapshotRuntimeState
} from '../../../test-support/history-cli-fixture.ts';
import { integrationSdkCli } from '../../../test-support/integration-sdk-build.ts';
import { executeOverkillCommand, type CommandOutput } from '../../../test-support/overkill-command-fixture.ts';
import { comparisonWork, retainComparisonRuns } from '../../../test-support/run-comparison-fixture.ts';

async function executeHistory(cwd: string, command: readonly string[]): Promise<CommandOutput> {
    return await executeOverkillCommand([ 'history', ...command ], { cwd });
}

async function assertRetainedRetry(assert: TestScope['assert'], runtimeStateDir: string): Promise<void> {
    const retained = await inspectRun({
        runtimeStateDir,
        runId: 'after',
        query: {
            work: [ comparisonWork.recovery ],
            attempts: [],
            failures: [],
            sections: [ 'diagnostics' ],
            limit: 100,
            maxBytes: 32_768,
            cursor: null
        }
    });
    if (retained.kind !== 'detailed') {
        throw new Error('Expected interrupted evidence with a result.');
    }
    const attempts = retained.entries.flatMap(function observation(entry) {
        return entry.kind === 'attempt' && entry.owner.kind === 'work'
            ? [ [ entry.owner.attempt, entry.verdict ] ]
            : [];
    });
    assert.deepEqual(
        attempts,
        [
            [ 0, 'fail' ],
            [ 1, 'pass' ]
        ]
    );
}

function assertPartialComparison(assert: TestScope['assert'], compared: Awaited<ReturnType<typeof compareRuns>>): void {
    const { failedVariant, unfinished } = comparisonWork;
    assert.partialDeepEqual(compared, { kind: 'compared' });
    if (compared.kind === 'compared') {
        assert.equal(
            compared
                .conditions
                .find(function selectionDifference(entry) {
                    return entry.field === 'selectedIdentities';
                })
                ?.kind,
            'changed'
        );
        assert.equal(
            compared
                .oneSided
                .find(function isFailedVariant(entry) {
                    return workIdentityKey(entry.workId) === workIdentityKey(failedVariant);
                })
                ?.side,
            'before'
        );
        assert.deepEqual(
            compared.unfinished.map(function unfinishedState(entry) {
                return [ entry.workId, entry.after.kind ];
            }),
            [
                [ unfinished, 'unfinished' ]
            ]
        );
    }
}

async function assertInterruptedInspection(
    assert: TestScope['assert'],
    cwd: string,
    runtimeStateDir: string
): Promise<void> {
    assert.partialDeepEqual(await inspectRun({ runtimeStateDir, runId: 'interrupted' }), {
        kind: 'detailed',
        recordKind: 'single',
        status: 'interrupted'
    });
    const shown = await executeHistory(cwd, [ 'show', 'interrupted' ]);
    assert.deepEqual([ shown.code, shown.stderr ], [ 0, '' ]);
    assert.includes(shown.stdout, 'Historical run interrupted (single) interrupted');
    assert.includes(shown.stdout, 'No result was recorded.');
}

async function assertHistoricalComparison(
    assert: TestScope['assert'],
    cwd: string,
    runtimeStateDir: string
): Promise<void> {
    assert.partialDeepEqual(
        await compareRuns({ runtimeStateDir, beforeId: 'before', afterId: 'after' }),
        { kind: 'compared' }
    );
    const { code, stdout, stderr } = await execute(process.execPath, [
        integrationSdkCli,
        'history',
        'compare',
        'before',
        'after'
    ], { cwd });
    assert.deepEqual([ code, stderr ], [ 0, '' ]);
    assert.true(
        stdout.includes('Newly failing 1, recovered 1, other transitions 2, one-sided 4, unfinished 1')
    );
    assert.true(stdout.includes('After after (single, interrupted)'));
    assert.true(stdout.includes('Condition seed:'));
    const { regression, recovery, failedVariant, passingVariant, runtimeVariant, workloadVariant, unfinished } =
        comparisonWork;
    for (
        const row of [
            `Newly failing: ${workIdentityKey(regression)} pass -> fail`,
            `Recovered: ${workIdentityKey(recovery)} fail -> pass`,
            `Only observed before: ${workIdentityKey(failedVariant)} fail`,
            `Only observed after: ${workIdentityKey(passingVariant)} pass`,
            `Only observed before: ${workIdentityKey(runtimeVariant)} fail`,
            `Only observed after: ${workIdentityKey(workloadVariant)} pass`,
            `Unfinished: ${workIdentityKey(unfinished)} pass -> unfinished`
        ]
    ) {
        assert.includes(stdout, row);
    }
}

async function assertMergedComparison(
    assert: TestScope['assert'],
    cwd: string,
    runtimeStateDir: string
): Promise<void> {
    const comparison = await compareRuns({ runtimeStateDir, beforeId: 'before', afterId: 'merged' });
    assert.partialDeepEqual(comparison, { kind: 'compared', after: { recordKind: 'merged' } });
    const output = await executeHistory(cwd, [ 'compare', 'before', 'merged' ]);
    assert.equal(output.code, 0);
    assert.includes(
        output.stdout,
        'After merged (merged, interrupted, conditions include merged reference facts)'
    );
}

async function assertUnavailableComparisons(
    assert: TestScope['assert'],
    cwd: string,
    runtimeStateDir: string
): Promise<void> {
    for (
        const [ afterId, reason ] of [
            [ 'missing', 'unavailable' ],
            [ 'compact', 'not-recorded' ],
            [ 'pruned', 'pruned' ],
            [ 'interrupted', 'no-result' ]
        ] as const
    ) {
        assert.deepEqual(await compareRuns({ runtimeStateDir, beforeId: 'before', afterId }), {
            kind: 'unavailable',
            sides: [ { side: 'after', runId: afterId, reason } ]
        });
        const output = await executeHistory(cwd, [ 'compare', 'before', afterId ]);
        assert.deepEqual([ output.code, output.stdout ], [ 2, '' ]);
        assert.includes(output.stderr, `detailed result unavailable (${reason})`);
    }
}

export const testNode = suite('retained run comparison', [
    test('compares final outcomes and shard-local unfinished work', async function (scope) {
        await inHistoryProject(async function (cwd) {
            const { runtimeStateDir } = await retainComparisonRuns(cwd);
            const compared = await compareRuns({ runtimeStateDir, beforeId: 'before', afterId: 'after' });
            scope.assert.equal(compared.kind, 'compared');
            if (compared.kind === 'compared') {
                const {
                    regression,
                    recovery,
                    unfinished,
                    failedVariant,
                    passingVariant,
                    runtimeVariant,
                    workloadVariant
                } = comparisonWork;
                scope.assert.deepEqual(
                    compared.newlyFailing.map(function (entry) {
                        return entry.workId;
                    }),
                    [ regression ]
                );
                scope.assert.deepEqual(
                    compared.recovered.map(function (entry) {
                        return entry.workId;
                    }),
                    [ recovery ]
                );
                scope.assert.deepEqual(
                    compared.otherTransitions.map(function (entry) {
                        return entry.after.verdict;
                    }),
                    [ 'inconclusive', 'skip' ]
                );
                scope.assert.deepEqual(
                    compared.oneSided.map(function (entry) {
                        return workIdentityKey(entry.workId);
                    }),
                    [ runtimeVariant, workloadVariant, failedVariant, passingVariant ].map(workIdentityKey)
                );
                scope.assert.deepEqual(
                    compared.unfinished.map(function (entry) {
                        return [ entry.workId, entry.before.kind, entry.after.kind ];
                    }),
                    [ [ unfinished, 'observed', 'unfinished' ] ]
                );
            }
        });
        return scope.assert.collect();
    }),
    test('reports recorded condition changes and unknowns', async function (scope) {
        await inHistoryProject(async function (cwd) {
            const { runtimeStateDir } = await retainComparisonRuns(cwd);
            const compared = await compareRuns({ runtimeStateDir, beforeId: 'before', afterId: 'after' });
            scope.assert.equal(compared.kind, 'compared');
            if (compared.kind === 'compared') {
                const conditions = new Map(compared.conditions.map(function (entry) {
                    return [ entry.field, entry ];
                }));
                scope.assert.deepEqual(
                    [
                        conditions.get('seed')?.after,
                        conditions.get('runtimes')?.kind,
                        conditions.get('workloads')?.kind,
                        conditions.get('runtimeMetadata')?.kind,
                        conditions.has('selectedIdentities')
                    ],
                    [ '99', 'changed', 'changed', 'unknown', false ]
                );
            }
        });
        return scope.assert.collect();
    }),
    test('prints a successful historical comparison without writing state', async function (scope) {
        await inHistoryProject(async function (cwd) {
            const { runtimeStateDir } = await retainComparisonRuns(cwd);
            await markUnexpectedTestImport(cwd, 'missing-test.ts');
            await mkdir(join(runtimeStateDir, 'history.lock'));
            const before = await snapshotRuntimeState(runtimeStateDir);
            await assertRetainedRetry(scope.assert, runtimeStateDir);
            await assertHistoricalComparison(scope.assert, cwd, runtimeStateDir);
            const entries = await readdir(cwd);
            scope.assert.false(entries.includes('test-imported'));
            scope.assert.deepEqual(await snapshotRuntimeState(runtimeStateDir), before);
        });
        return scope.assert.collect();
    }),
    test('distinguishes different recorded selections from unfinished work', async function (scope) {
        await inHistoryProject(async function (cwd) {
            const { runtimeStateDir, after, writeRecord } = await retainComparisonRuns(cwd);
            await writeRecord('partial', {
                ...after,
                id: 'partial',
                facts: {
                    ...after.facts,
                    reproducibility: {
                        ...after.facts.reproducibility,
                        selectedIdentities: after.identities
                    }
                }
            });
            const compared = await compareRuns({ runtimeStateDir, beforeId: 'before', afterId: 'partial' });
            const { failedVariant, unfinished } = comparisonWork;
            assertPartialComparison(scope.assert, compared);
            const output = await executeHistory(cwd, [ 'compare', 'before', 'partial' ]);
            scope.assert.deepEqual([ output.code, output.stderr ], [ 0, '' ]);
            scope.assert.includes(output.stdout, 'Condition selectedIdentities:');
            scope.assert.includes(output.stdout, `Only observed before: ${workIdentityKey(failedVariant)} fail`);
            scope.assert.includes(output.stdout, `Unfinished: ${workIdentityKey(unfinished)} pass -> unfinished`);
        });
        return scope.assert.collect();
    }),
    test('preserves the reasons that detailed results are unavailable', async function (scope) {
        await inHistoryProject(async function (cwd) {
            const { runtimeStateDir, before, writeRecord } = await retainComparisonRuns(cwd);
            const compact = compactRunRecord({
                ...before,
                request: { profile: 'microtest' },
                execution: before.facts.execution
            });
            await writeRecord('compact', { ...compact, id: 'compact', detailAvailability: 'not-recorded' });
            await writeRecord('pruned', { ...compact, id: 'pruned', detailAvailability: 'pruned' });
            await writeRecord('interrupted', { ...before, id: 'interrupted', status: 'interrupted', result: null });
            const snapshot = await snapshotRuntimeState(runtimeStateDir);
            await assertInterruptedInspection(scope.assert, cwd, runtimeStateDir);
            await assertUnavailableComparisons(scope.assert, cwd, runtimeStateDir);
            scope.assert.deepEqual(await snapshotRuntimeState(runtimeStateDir), snapshot);
        });
        return scope.assert.collect();
    }),
    test('compares merged results with unique work and rejects duplicates', async function (scope) {
        await inHistoryProject(async function (cwd) {
            const { runtimeStateDir, after, writeRecord } = await retainComparisonRuns(cwd);
            const merged = {
                ...after,
                id: 'merged',
                kind: 'merged',
                lineage: [ { id: 'after', path: 'after.json' } ],
                runtime: [ null ]
            };
            await writeRecord('merged', merged);
            await assertMergedComparison(scope.assert, cwd, runtimeStateDir);
            await writeRecord('merged', {
                ...merged,
                result: { ...merged.result, perTest: [ ...merged.result.perTest, ...merged.result.perTest ] }
            });
            await scope.assert.rejects(async function compareAmbiguousRun() {
                return await compareRuns({ runtimeStateDir, beforeId: 'before', afterId: 'merged' });
            }, { message: /duplicate final outcomes/u });
        });
        return scope.assert.collect();
    }),
    test('rejects invalid IDs and corrupt or unsupported records', async function (scope) {
        await inHistoryProject(async function (cwd) {
            const { runtimeStateDir, before, writeRecord } = await retainComparisonRuns(cwd);
            await writeRecord('unsupported', { ...before, id: 'unsupported', version: 99 });
            await writeRecord('corrupt', { ...before, id: 'wrong' });
            for (
                const [ afterId, message ] of [
                    [ 'unsupported', /Unsupported run record schema version/u ],
                    [ 'corrupt', /identity does not match/u ],
                    [ '../invalid', /explicit before and after run IDs/u ]
                ] as const
            ) {
                await scope.assert.rejects(async function compareInvalidRun() {
                    return await compareRuns({ runtimeStateDir, beforeId: 'before', afterId });
                }, { message });
            }
        });
        return scope.assert.collect();
    })
]);
