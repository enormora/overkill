import { execFile } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { suite, test } from '@overkill-dev/test';
import { workIdentityKey } from '../../../engine/identity.ts';
import { compareRuns } from '../../../packages/run/run.entry-point.ts';
import { compactRunRecord } from '../../../run/compact-run-record.ts';
import { inHistoryProject } from '../../../test-support/history-cli-fixture.ts';
import { comparisonWork, retainComparisonRuns } from '../../../test-support/run-comparison-fixture.ts';

const binary = fileURLToPath(new URL('../../../packages/test/overkill.entry-point.ts', import.meta.url));

type CommandOutput = { readonly code: number; readonly stdout: string; readonly stderr: string; };

async function execute(cwd: string, afterId: string): Promise<CommandOutput> {
    const args = [ '--disable-warning=PERM0004', binary, 'history', 'compare', 'before', afterId ];
    return new Promise(function (resolve, reject) {
        execFile(process.execPath, args, { cwd }, function (error, stdout, stderr) {
            const code = error === null ? 0 : error.code;
            if (typeof code === 'number') {
                resolve({ code, stdout, stderr });
            } else {
                reject(new Error('Could not execute history compare.', { cause: error }));
            }
        });
    });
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
                scope.assert.deepEqual([
                    conditions.get('seed')?.after,
                    conditions.get('runtimes')?.kind,
                    conditions.get('workloads')?.kind,
                    conditions.get('runtimeMetadata')?.kind,
                    conditions.has('selectedIdentities')
                ], [ '99', 'changed', 'changed', 'unknown', false ]);
            }
        });
        return scope.assert.collect();
    }),
    test('prints a successful historical comparison without writing state', async function (scope) {
        await inHistoryProject(async function (cwd) {
            const { runtimeStateDir, runs } = await retainComparisonRuns(cwd);
            const file = join(runs, 'before.json');
            const beforeText = await readFile(file, 'utf8');
            const { code, stdout, stderr } = await execute(cwd, 'after');
            scope.assert.deepEqual([ code, stderr ], [ 0, '' ]);
            scope.assert.true(
                stdout.includes('Newly failing 1, recovered 1, other transitions 2, one-sided 4, unfinished 1')
            );
            scope.assert.true(stdout.includes('After after (single, interrupted)'));
            scope.assert.true(stdout.includes('Condition seed:'));
            scope.assert.deepEqual(await readdir(runtimeStateDir), [ 'runs' ]);
            scope.assert.equal(await readFile(file, 'utf8'), beforeText);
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
            await writeRecord('started', { ...before, id: 'started', status: 'started', result: null });
            for (
                const [ afterId, reason ] of [
                    [ 'missing', 'unavailable' ],
                    [ 'compact', 'not-recorded' ],
                    [ 'pruned', 'pruned' ],
                    [ 'started', 'no-result' ]
                ] as const
            ) {
                scope.assert.deepEqual(await compareRuns({ runtimeStateDir, beforeId: 'before', afterId }), {
                    kind: 'unavailable',
                    sides: [ { side: 'after', runId: afterId, reason } ]
                });
            }
            const output = await execute(cwd, 'pruned');
            scope.assert.deepEqual([ output.code, output.stderr.includes('detailed result unavailable (pruned)') ], [
                2,
                true
            ]);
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
            const comparison = await compareRuns({ runtimeStateDir, beforeId: 'before', afterId: 'merged' });
            scope.assert.equal(comparison.kind, 'compared');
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
            await writeRecord('unsupported', { ...before, id: 'unsupported', version: 2 });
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
