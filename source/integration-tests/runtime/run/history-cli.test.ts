import { rm, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { suite, table, test, type TestScope } from '@overkill-dev/test';

import { compareRuns, inspectCaseHistory, inspectRun } from '../../../packages/run/run.entry-point.ts';
import { createLazyNodeCommandLineRunner } from '../../../packages/run/command-line.entry-point.ts';
import {
    execute,
    inHistoryProject,
    matchingCaseIds,
    prepareCaseHistory,
    recordedCase,
    snapshotRuntimeState
} from '../../../test-support/history-cli-fixture.ts';
import { completedHistoryRecord, historyWork } from '../../../test-support/history-record-fixture.ts';
import { executeOverkillCommand } from '../../../test-support/overkill-command-fixture.ts';
import { integrationSdkCli as binary } from '../../../test-support/integration-sdk.ts';

const prunedCaseArgs = [ 'history', 'case', '--scope', 'project', '--file', 'test.ts', '--title', 'example' ] as const;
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
async function prepareRuns(cwd: string): Promise<string> {
    const now = new Date();
    const record = { ...completedHistoryRecord('completed'), startedAt: now.toISOString() };
    const runs = path.join(cwd, '.overkill/runs');
    await mkdir(runs, { recursive: true });
    await writeFile(
        path.join(cwd, 'overkill.config.js'),
        'export const config = { history: { detailedRunLimit: 0 } };'
    );
    await writeFile(path.join(runs, 'completed.json'), JSON.stringify(record));
    await writeFile(
        path.join(runs, 'interrupted.json'),
        JSON.stringify({
            ...record,
            id: 'interrupted',
            status: 'interrupted',
            result: null
        })
    );
    return record.startedAt;
}
async function assertTestWasNotImported(assert: TestScope['assert'], cwd: string): Promise<void> {
    const entries = await readdir(cwd);
    assert.false(entries.includes('test-imported'));
}

async function assertMatchingCases(
    assert: TestScope['assert'],
    runtimeStateDir: string,
    stdout: string
): Promise<void> {
    const cases = stdout.trimEnd().split(/^Case /mu).slice(1);
    const expected = await Promise.all(matchingCaseIds.map(async function readExactCase(caseId) {
        const history = await inspectCaseHistory({ runtimeStateDir, scope: 'project', caseId });
        if (history.kind !== 'recorded') {
            throw new Error('Expected an exact match for each stored identity.');
        }
        const { counters } = history;
        return [
            `Passed ${counters.passed}, failed ${counters.failed}, skipped ${counters.skipped}, ` +
            `inconclusive ${counters.inconclusive}`,
            'RUN ID\tOBSERVED\tSTATUS\tDETAIL\tCHECKOUT',
            ...history.observations.map(function observationLine(observation) {
                const { runId, observedAt, status, detailAvailability, checkout } = observation;
                return [ runId, observedAt, status, detailAvailability, checkout ?? 'unknown' ].join('\t');
            })
        ]
            .join('\n');
    }));
    const rendered = cases.map(function splitCase(value) {
        const [ id = '', ...lines ] = value.trimEnd().split('\n');
        const caseId: unknown = JSON.parse(id);
        return { caseId, body: lines.join('\n') };
    });
    assert.deepEqual(
        rendered.map(function identity(entry) {
            return entry.caseId;
        }),
        matchingCaseIds
    );
    assert.deepEqual(
        rendered.map(function body(entry) {
            return entry.body;
        }),
        expected
    );
}

async function assertPrunedComparison(
    assert: TestScope['assert'],
    cwd: string,
    runtimeStateDir: string
): Promise<void> {
    const comparison = await compareRuns({ runtimeStateDir, beforeId: 'completed', afterId: 'completed' });
    assert.deepEqual(comparison, {
        kind: 'unavailable',
        sides: [
            { side: 'before', runId: 'completed', reason: 'pruned' },
            { side: 'after', runId: 'completed', reason: 'pruned' }
        ]
    });
    const compared = await executeOverkillCommand([ 'history', 'compare', 'completed', 'completed' ], { cwd });
    assert.deepEqual([ compared.code, compared.stdout ], [ 2, '' ]);
    assert.includes(compared.stderr, 'detailed result unavailable (pruned)');
}

async function assertPrunedDetails(
    assert: TestScope['assert'],
    cwd: string,
    runtimeStateDir: string
): Promise<void> {
    assert.partialDeepEqual(await inspectRun({ runtimeStateDir, runId: 'completed' }), {
        kind: 'compact',
        detailAvailability: 'pruned'
    });
    const history = await inspectCaseHistory({ runtimeStateDir, scope: 'project', caseId: historyWork.case });
    assert.partialDeepEqual(history, {
        kind: 'recorded',
        observations: [ { runId: 'completed', status: 'passed', detailAvailability: 'pruned' } ]
    });
    const [ shown, pruned ] = await Promise.all([
        executeOverkillCommand([ 'history', 'show', 'completed' ], { cwd }),
        executeOverkillCommand(prunedCaseArgs, { cwd })
    ]);
    assert.deepEqual(
        [
            shown.code,
            shown.stdout.includes('Detailed evidence: pruned.'),
            pruned.code,
            pruned.stdout.includes('\tpassed\tpruned')
        ],
        [ 0, true, 0, true ]
    );
}

async function assertRetainedSummary(
    assert: TestScope['assert'],
    cwd: string,
    runtimeStateDir: string
): Promise<void> {
    const afterRemoval = await snapshotRuntimeState(runtimeStateDir);
    assert.partialDeepEqual(await inspectRun({ runtimeStateDir, runId: 'completed' }), {
        kind: 'summary',
        detailAvailability: 'unavailable',
        entries: [ { kind: 'summary', value: { id: 'completed', status: 'passed' } } ]
    });
    const [ summary, unavailable, unknown ] = await Promise.all([
        executeOverkillCommand([ 'history', 'show', 'completed' ], { cwd }),
        executeOverkillCommand(prunedCaseArgs, { cwd }),
        executeOverkillCommand([ 'history', 'show', 'unknown' ], { cwd })
    ]);
    assert.deepEqual(
        [
            summary.code,
            summary.stdout.includes('Historical run completed passed'),
            unavailable.code,
            unavailable.stdout.includes('\tpassed\tunavailable'),
            unknown.code,
            unknown.stderr.includes('Run unknown is unavailable.')
        ],
        [ 0, true, 0, true, 2, true ]
    );
    assert.deepEqual(await snapshotRuntimeState(runtimeStateDir), afterRemoval);
}

async function assertMergedInspection(
    assert: TestScope['assert'],
    cwd: string,
    runtimeStateDir: string
): Promise<void> {
    const merged = await inspectRun({
        runtimeStateDir,
        runId: 'merged',
        query: { work: [], attempts: [], failures: [], sections: [ 'facts' ], limit: 1, maxBytes: 32_768, cursor: null }
    });
    assert.partialDeepEqual(merged, {
        kind: 'detailed',
        recordKind: 'merged',
        entries: [ { kind: 'facts', name: 'lineage', value: [ { id: 'shard', path: 'shard.json' } ] } ]
    });
    const shown = await executeOverkillCommand([ 'history', 'show', 'merged' ], { cwd });
    assert.equal(shown.code, 0);
    assert.includes(shown.stdout, 'Historical run merged (merged) completed');
}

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
                await assertMergedInspection(scope.assert, cwd, runtimeStateDir);
                await assertMatchingCases(scope.assert, runtimeStateDir, output.stdout);
                await assertTestWasNotImported(scope.assert, cwd);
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
                [ mergedPath, '{"version":99}', 'Cannot read run merged: Unsupported run record schema version 99' ],
                [ mergedPath, 'invalid', 'Cannot read run merged' ],
                [ indexPath, '{"version":99}', 'Unsupported history schema version 99' ],
                [ indexPath, 'corrupt index', 'overkill history compact' ]
            ] as const;
            for (const [ file, content, message ] of unreadableState) {
                await writeFile(file, content);
                const before = await snapshotRuntimeState(runtimeStateDir);
                await scope.assert.rejects(async function inspectUnreadableCase() {
                    return await inspectCaseHistory({
                        runtimeStateDir,
                        scope: 'project',
                        caseId: recordedCase.identity
                    });
                }, { message: new RegExp(message, 'u') });
                const result = await executeOverkillCommand(caseHistoryArgs, { cwd });
                scope.assert.deepEqual([ result.code, result.stdout ], [ 2, '' ]);
                scope.assert.includes(result.stderr, message);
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
            await prepareRuns(cwd);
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
                await prepareRuns(cwd);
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
            await prepareRuns(cwd);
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
            const startedAt = await prepareRuns(cwd);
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
            await prepareRuns(cwd);
            await executeOverkillCommand([ 'history', 'compact' ], { cwd });
            const runtimeStateDir = path.join(cwd, '.overkill');
            await executeOverkillCommand([ 'history', 'prune' ], { cwd });
            const before = await snapshotRuntimeState(runtimeStateDir);
            await assertPrunedDetails(scope.assert, cwd, runtimeStateDir);
            await assertPrunedComparison(scope.assert, cwd, runtimeStateDir);
            scope.assert.deepEqual(await snapshotRuntimeState(runtimeStateDir), before);
            await rm(path.join(cwd, '.overkill/runs/completed.json'));
            await assertRetainedSummary(scope.assert, cwd, runtimeStateDir);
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
