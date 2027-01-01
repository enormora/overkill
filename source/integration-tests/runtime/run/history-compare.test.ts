import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { suite, test } from '@overkill-dev/test';
import { workIdentityKey } from '../../../test-backbone/identity.ts';
import { compareRuns } from '../../../packages/run/run.entry-point.ts';
import { compactRunRecord } from '../../../run/compact-run-record.ts';
import {
    inHistoryProject,
    markUnexpectedTestImport,
    snapshotRuntimeState
} from '../../../test-support/history-cli-fixture.ts';

import { executeOverkillCommand } from '../../../test-support/overkill-command-fixture.ts';
import { comparisonWork, retainComparisonRuns } from '../../../test-support/run-comparison-fixture.ts';
import {
    assertHistoricalComparison,
    assertInterruptedInspection,
    assertMergedComparison,
    assertPartialComparison,
    assertRetainedRetry,
    assertUnavailableComparison
} from '../support/run-comparison-evidence.ts';

export const testNode = suite('retained run comparison', [
    test('prints a successful historical comparison without writing state', async function (scope) {
        await inHistoryProject(async function (cwd) {
            const { runtimeStateDir } = await retainComparisonRuns(cwd);
            await markUnexpectedTestImport(cwd, 'missing-test.ts');
            await mkdir(join(runtimeStateDir, 'history.lock'));
            const before = await snapshotRuntimeState(runtimeStateDir);
            await scope.assert(assertRetainedRetry, runtimeStateDir);
            await scope.assert(assertHistoricalComparison, cwd, runtimeStateDir);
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
            scope.assert(assertPartialComparison, compared);
            const output = await executeOverkillCommand([ 'history', 'compare', 'before', 'partial' ], { cwd });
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
            await scope.assert(assertInterruptedInspection, cwd, runtimeStateDir);
            for (
                const { afterId, reason } of [
                    { afterId: 'missing', reason: 'unavailable' },
                    { afterId: 'compact', reason: 'not-recorded' },
                    { afterId: 'pruned', reason: 'pruned' },
                    { afterId: 'interrupted', reason: 'no-result' }
                ]
            ) {
                await scope.assert(assertUnavailableComparison, cwd, { runtimeStateDir, afterId, reason });
            }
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
                lineage: [ { id: 'after', path: 'after.json' } ]
            };
            await writeRecord('merged', merged);
            await scope.assert(assertMergedComparison, cwd, runtimeStateDir);
            await writeRecord('merged', {
                ...merged,
                result: { ...merged.result, perTest: [ ...merged.result.perTest, ...merged.result.perTest ] }
            });
            await scope.assert.rejects(async function compareAmbiguousRun() {
                return await compareRuns({ runtimeStateDir, beforeId: 'before', afterId: 'merged' });
            }, {
                message:
                    'Cannot compare run merged: duplicate final outcomes for ["missing-test.ts",[],"regression",null].'
            });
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
