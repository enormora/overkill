import { rm, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { suite, table, test } from '@overkill-dev/test';

import { inspectCaseHistory } from '../../../packages/run/run.entry-point.ts';
import { createLazyNodeCommandLineRunner } from '../../../packages/run/command-line.entry-point.ts';
import {
    execute,
    inHistoryProject,
    prepareCaseHistory,
    recordedCase,
    snapshotRuntimeState
} from '../../../test-support/history-cli-fixture.ts';
import { prepareAccountedRuns } from '../../../test-support/accounted-history-fixture.ts';

import { executeOverkillCommand } from '../../../test-support/overkill-command-fixture.ts';
import { integrationSdkCli as binary } from '../../../test-support/integration-sdk.ts';
import {
    assertMatchingCases,
    assertMergedInspection,
    assertPrunedComparison,
    assertPrunedDetails,
    assertRetainedSummary
} from '../support/retained-history-evidence.ts';

const caseHistoryArgs = [
    'history',
    'case',
    '--scope',
    'project',
    '--file',
    'EXAMPLE.TS',
    '--title',
    'BROKEN'
] as const;
export const testNode = suite('history CLI', [
    test('lists recorded history when no execution engine is available', async function (scope) {
        const runner = createLazyNodeCommandLineRunner(async function unavailableEngine() {
            throw new Error('Execution engine unavailable.');
        });
        await inHistoryProject(async function listHistory(cwd) {
            await prepareCaseHistory(cwd);
            const result = await runner.history.list({ configPath: null, cwd, dryRun: false, yes: false });
            scope.assert.equal(result.exitCode, 0);
            scope.assert.includes(result.stdoutLines.join('\n'), 'ID\tSTARTED\tPROFILE');
        });
        return scope.assert.collect();
    }),
    test('typed case history picks the full identity and reports per-run detail availability', async function (scope) {
        await inHistoryProject(async function inspectExactCase(cwd) {
            const { runtimeStateDir } = await prepareCaseHistory(cwd);
            const { identity, counters, observations } = recordedCase;
            const [ legacy, merged, ordinary ] = observations;
            const typed = await inspectCaseHistory({ runtimeStateDir, scope: 'project', caseId: identity });
            scope.assert.deepEqual(typed, {
                kind: 'recorded',
                caseId: identity,
                counters,
                observations: [
                    { ...merged, checkout: null, detailAvailability: 'available' },
                    { ...ordinary, checkout: null, detailAvailability: 'not-recorded' },
                    { ...legacy, checkout: null, detailAvailability: 'unavailable' }
                ]
            });
            const unknown = { ...identity, suite: [ 'missing' ] };
            scope.assert.deepEqual(await inspectCaseHistory({ runtimeStateDir, scope: 'project', caseId: unknown }), {
                kind: 'unavailable',
                caseId: unknown
            });
        });
        return scope.assert.collect();
    }),
    test(
        'case prints all matching stored identities without importing source or writing state',
        async function (scope) {
            await inHistoryProject(async function inspectMatchingCases(cwd) {
                const { runtimeStateDir } = await prepareCaseHistory(cwd);
                await mkdir(path.join(runtimeStateDir, 'history.lock'));
                const before = await snapshotRuntimeState(runtimeStateDir);
                const output = await execute(process.execPath, [ binary, ...caseHistoryArgs ], { cwd });
                scope.assert.deepEqual([ output.code, output.stderr ], [ 0, '' ]);
                await scope.assert(assertMergedInspection, cwd, runtimeStateDir);
                await scope.assert(assertMatchingCases, runtimeStateDir, output.stdout);
                const entries = await readdir(cwd);
                scope.assert.false(entries.includes('test-imported'));
                scope.assert.deepEqual(await snapshotRuntimeState(runtimeStateDir), before);
            });
            return scope.assert.collect();
        }
    ),
    test('case rejects missing selectors, unknown identities, and missing history', async function (scope) {
        await inHistoryProject(async function rejectCases(cwd) {
            const missingSelector = await executeOverkillCommand(caseHistoryArgs.slice(0, -2), { cwd });
            const blankSelector = await executeOverkillCommand([ ...caseHistoryArgs.slice(0, -1), ' ' ], { cwd });
            scope.assert.deepEqual([ missingSelector.code, blankSelector.code ], [ 3, 3 ]);
            const missingIndex = await executeOverkillCommand(caseHistoryArgs, { cwd });
            scope.assert.equal(missingIndex.code, 2);
            scope.assert.includes(missingIndex.stderr, 'overkill history compact');

            await prepareCaseHistory(cwd);
            const unmatched = await executeOverkillCommand([ ...caseHistoryArgs.slice(0, -1), 'missing' ], { cwd });
            scope.assert.equal(unmatched.code, 2);
            scope.assert.includes(unmatched.stderr, 'No retained case history matches');
        });
        return scope.assert.collect();
    }),
    test('case reports corrupt and unsupported evidence without repairing it', async function (scope) {
        await inHistoryProject(async function unreadableRecords(cwd) {
            const { indexPath, mergedPath, runtimeStateDir } = await prepareCaseHistory(cwd);
            const unreadableState = [
                [
                    mergedPath,
                    '{"version":99}',
                    'Cannot read run merged: Unsupported run record schema version 99. Use a compatible Overkill version.',
                    'Cannot read run merged: Unsupported run record schema version 99. Use a compatible Overkill version.'
                ],
                [
                    mergedPath,
                    '[',
                    'Cannot read run merged: Corrupt run record.',
                    'Cannot read run merged: Corrupt run record: Unexpected end of JSON input'
                ],
                [
                    indexPath,
                    '{"version":99}',
                    'Unsupported history schema version 99. Use a compatible Overkill version.',
                    'Unsupported history schema version 99. Use a compatible Overkill version.'
                ],
                [
                    indexPath,
                    '[',
                    'Compact history index is corrupt. Run overkill history compact to repair it.',
                    'Compact history index is corrupt. Run overkill history compact to repair it. ' +
                    'Unexpected end of JSON input'
                ]
            ] as const;
            for (const [ file, content, message, printed ] of unreadableState) {
                await writeFile(file, content);
                const before = await snapshotRuntimeState(runtimeStateDir);
                await scope.assert.rejects(async function inspectUnreadableCase() {
                    return await inspectCaseHistory({
                        runtimeStateDir,
                        scope: 'project',
                        caseId: recordedCase.identity
                    });
                }, { message });
                const result = await executeOverkillCommand(caseHistoryArgs, { cwd });
                scope.assert.deepEqual([ result.code, result.stdout ], [ 2, '' ]);
                scope.assert.includes(result.stderr, printed);
                scope.assert.deepEqual(await snapshotRuntimeState(runtimeStateDir), before);
            }
        });
        return scope.assert.collect();
    }),
    test('replay dispatch rejects nonterminals and forwards explicit ids', async function (scope) {
        await inHistoryProject(async function replayCommands(cwd) {
            const missing = await execute(process.execPath, [ binary, 'replay' ], { cwd });
            scope.assert.equal(missing.code, 3);
            scope.assert.includes(missing.stderr, 'overkill history list');
            const explicit = await execute(process.execPath, [ binary, 'replay', 'chosen', '--config', 'custom.js' ], {
                cwd
            });
            scope.assert.equal(explicit.code, 3);
            scope.assert.includes(explicit.stderr, 'custom.js');
            const extra = await execute(process.execPath, [ binary, 'replay', 'a', 'b' ], { cwd });
            scope.assert.equal(extra.code, 3);
            const invalid = await execute(process.execPath, [ binary, 'replay', '--yes' ], { cwd });
            scope.assert.notEqual(invalid.code, 0);
        });
        return scope.assert.collect();
    }),
    test('lists without taking the history lock', async function (scope) {
        await inHistoryProject(async function listRetainedRuns(cwd) {
            await prepareAccountedRuns(cwd);
            await executeOverkillCommand([ 'history', 'compact' ], { cwd });
            const lock = path.join(cwd, '.overkill', 'history.lock');
            await mkdir(lock);
            const listed = await executeOverkillCommand([ 'history', 'list', '--scope', 'project' ], { cwd });
            scope.assert.equal(listed.code, 0);
            scope.assert.includes(listed.stdout, 'completed');
            scope.assert.deepEqual(await readdir(lock), []);
        });
        return scope.assert.collect();
    }),
    table({
        title: 'list reports unreadable referenced records',
        cases: [
            { source: '{', message: 'Corrupt run record' },
            { source: '{"version":99}', message: 'Unsupported run record schema version 99' }
        ],
        caseTitle(example) {
            return example.message;
        },
        async test(scope) {
            const { source, message } = scope.parameters;
            await inHistoryProject(async function listUnreadableRecord(cwd) {
                await prepareAccountedRuns(cwd);
                await executeOverkillCommand([ 'history', 'compact' ], { cwd });
                const record = path.join(cwd, '.overkill', 'runs', 'completed.json');
                const index = path.join(cwd, '.overkill', 'history', 'index.json');
                const before = await readFile(index, 'utf8');
                await writeFile(record, source);
                const failed = await executeOverkillCommand([ 'history', 'list', '--scope', 'project' ], { cwd });
                scope.assert.deepEqual(
                    [ failed.code, failed.stdout, failed.stderr.includes(message) ],
                    [ 2, '', true ]
                );
                scope.assert.deepEqual(
                    [ await readFile(record, 'utf8'), await readFile(index, 'utf8') ],
                    [ source, before ]
                );
            });
            return scope.assert.collect();
        }
    }),
    test('list preserves a readable summary when its record is missing', async function (scope) {
        await inHistoryProject(async function listSummary(cwd) {
            await prepareAccountedRuns(cwd);
            await executeOverkillCommand([ 'history', 'compact' ], { cwd });
            await rm(path.join(cwd, '.overkill', 'runs', 'completed.json'));
            const list = await executeOverkillCommand([ 'history', 'list', '--scope', 'project' ], { cwd });
            scope.assert.equal(list.code, 0);
            scope.assert.includes(list.stdout, '\tpassed\t100\tunavailable');
        });
        return scope.assert.collect();
    }),
    test('history reads leave an absent state directory absent', async function (scope) {
        await inHistoryProject(async function readAbsentHistory(cwd) {
            for (
                const args of [
                    [ 'list' ],
                    [ 'show', 'absent' ],
                    [ 'compare', 'before', 'after' ],
                    caseHistoryArgs.slice(1)
                ]
            ) {
                const result = await executeOverkillCommand([ 'history', ...args ], { cwd });
                scope.assert.equal(result.code, 2);
            }
            const entries = await readdir(cwd);
            scope.assert.false(entries.includes('.overkill'));
        });
        return scope.assert.collect();
    }),
    test('list renders persisted outcomes and prune reports applied removals', async function (scope) {
        await inHistoryProject(async function recordedCommands(cwd) {
            const startedAt = await prepareAccountedRuns(cwd);
            const compact = await executeOverkillCommand([ 'history', 'compact' ], { cwd });
            scope.assert.equal(compact.code, 0);
            const list = await executeOverkillCommand([ 'history', 'list', '--scope', 'project' ], { cwd });
            scope.assert.includes(list.stdout, `completed\t${startedAt}\tunit\tmicrotest\tpassed\t100\tavailable`);
            scope.assert.includes(
                list.stdout,
                `interrupted\t${startedAt}\tunit\tmicrotest\tinterrupted\t\tavailable-interrupted`
            );
            const prune = await executeOverkillCommand([ 'history', 'prune' ], { cwd });
            scope.assert.equal(prune.code, 0);
            scope.assert.includes(prune.stdout, 'Compacted 2 detailed records.');
        });
        return scope.assert.collect();
    }),
    test('show reads pruned details and retained summaries', async function (scope) {
        await inHistoryProject(async function showAfterPrune(cwd) {
            await prepareAccountedRuns(cwd);
            await executeOverkillCommand([ 'history', 'compact' ], { cwd });
            const runtimeStateDir = path.join(cwd, '.overkill');
            await executeOverkillCommand([ 'history', 'prune' ], { cwd });
            const before = await snapshotRuntimeState(runtimeStateDir);
            await scope.assert(assertPrunedDetails, cwd, runtimeStateDir);
            await scope.assert(assertPrunedComparison, cwd, runtimeStateDir);
            scope.assert.deepEqual(await snapshotRuntimeState(runtimeStateDir), before);
            await rm(path.join(cwd, '.overkill/runs/completed.json'));
            await scope.assert(assertRetainedSummary, cwd, runtimeStateDir);
        });
        return scope.assert.collect();
    }),
    test(
        'binary dispatches compact, list, dry-run and confirmed clear without test profiles',
        async function (scope) {
            await inHistoryProject(async function runCommands(cwd) {
                const compact = await execute(process.execPath, [ binary, 'history', 'compact' ], { cwd });
                scope.assert.includes(compact.stdout, 'Compacted 0 retained runs.');
                const list = await execute(process.execPath, [ binary, 'history', 'list' ], { cwd });
                scope.assert.includes(list.stdout, 'REPLAY');
                const prune = await execute(process.execPath, [ binary, 'history', 'prune', '--dry-run' ], { cwd });
                scope.assert.includes(prune.stdout, 'Would remove');
                const clear = await execute(process.execPath, [ binary, 'history', 'clear', '--yes' ], { cwd });
                scope.assert.includes(clear.stdout, 'History cleared.');
            });
            return scope.assert.collect();
        }
    ),
    test('noninteractive clear and unsupported flags fail as argument errors', async function (scope) {
        await inHistoryProject(async function rejectCommands(cwd) {
            const clear = await execute(process.execPath, [ binary, 'history', 'clear' ], { cwd });
            scope.assert.equal(clear.code, 3);
            const invalid = await execute(process.execPath, [ binary, 'history', 'list', '--yes' ], { cwd });
            scope.assert.equal(invalid.code, 3);
        });
        return scope.assert.collect();
    })
]);
