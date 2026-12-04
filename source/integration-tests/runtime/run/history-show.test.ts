import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { suite, test, type TestScope } from '@overkill-dev/test';
import { inspectRun } from '../../../packages/run/run.entry-point.ts';
import {
    type CommandOutput,
    execute,
    historyTestBinary as binary,
    inHistoryProject,
    markUnexpectedTestImport,
    snapshotRuntimeState
} from '../../../test-support/history-cli-fixture.ts';
import { prepareInspection, readRecordedRunId, writeFailingTest } from '../../../test-support/history-show-fixture.ts';

function assertHistoricalFailureOutput(
    assert: TestScope['assert'],
    runId: string,
    shown: CommandOutput,
    caseHistory: CommandOutput
): void {
    assert.deepEqual([ shown.code, caseHistory.code ], [ 0, 0 ]);
    assert.deepEqual(
        [
            shown.stdout.includes('attempt 0'),
            shown.stdout.includes('nested'),
            shown.stdout.includes('failed=1')
        ],
        [ true, true, true ]
    );
    assert.deepEqual([
        caseHistory.stdout.includes('Passed 0, failed 1, skipped 0, inconclusive 0'),
        caseHistory.stdout.includes('\tfailed\tavailable'),
        shown.stdout.includes(`Historical run ${runId} (single) completed`)
    ], [ true, true, true ]);
}

async function assertRecordedFailure(
    assert: TestScope['assert'],
    runtimeStateDir: string,
    runId: string
): Promise<void> {
    const inspection = await inspectRun({ runtimeStateDir, runId });
    const failed = inspection.kind === 'detailed' ? inspection.result?.perTest[0] : undefined;
    if (failed === undefined) {
        throw new Error('Expected the recorded failure.');
    }
    assert.partialDeepEqual(failed, {
        workId: { case: { title: 'broken' } },
        attempts: [ { attempt: { index: 0 } } ],
        outcome: {
            kind: 'fail',
            failures: [ {
                kind: 'assertion',
                checks: [ {
                    diff: {
                        kind: 'object',
                        operations: [ {
                            operation: 'replace',
                            path: [ { kind: 'property', key: { kind: 'string', value: 'nested' } } ],
                            from: { kind: 'number', value: 1 },
                            to: { kind: 'number', value: 2 }
                        } ]
                    }
                } ]
            } ]
        }
    });
}

async function assertPresentInspection(
    assert: TestScope['assert'],
    cwd: string,
    fixture: Awaited<ReturnType<typeof prepareInspection>>,
    inspection: Extract<Awaited<ReturnType<typeof inspectRun>>, { readonly kind: 'detailed'; }>
): Promise<void> {
    const { file, index, source } = fixture;
    assert.partialDeepEqual(inspection.artifacts, [ {
        artifact: {
            payload: {
                kind: 'runtime-attachment',
                content: { completion: { kind: 'incomplete', reason: 'interrupted' } }
            }
        },
        availability: 'available',
        files: [ { path: '.overkill/attachment.bin', availability: 'available' } ]
    }, {
        artifact: { payload: { kind: 'runtime-attachment', content: { kind: 'omitted', reason: 'byte-limit' } } },
        availability: 'not-recorded',
        files: []
    }, {
        artifact: { payload: { kind: 'captured-output', text: 'retained text', truncated: true } },
        availability: 'available',
        files: []
    } ]);
    assert.equal(inspection.result?.runnerErrors[0]?.message, 'retained run error');
    const show = await execute(process.execPath, [ binary, 'history', 'show', 'retained' ], { cwd });
    assert.deepEqual(
        {
            code: show.code,
            header: show.stdout.includes('Historical run retained (single) completed'),
            counts: show.stdout.includes('passed=2'),
            attachment: show.stdout.includes('attachment.bin (available)'),
            record: await readFile(file, 'utf8'),
            index: await readFile(index, 'utf8')
        },
        { code: 0, header: true, counts: true, attachment: true, record: source, index: 'corrupt index' }
    );
    assert.includes(show.stdout, 'stdout [run] (capture truncated) retained text');
    assert.includes(show.stdout, 'runner error [run] retained run error');
    assert.includes(show.stdout, 'artifact attachment [run] not-recorded (byte-limit)');
}

async function recordFailureThenReplaceSource(
    assert: TestScope['assert'],
    cwd: string,
    titles: readonly string[]
): Promise<string> {
    await writeFailingTest(cwd, titles);
    const run = await execute(
        process.execPath,
        [ binary, 'run', '--profile', 'unit', '--record', 'example.ts' ],
        { cwd }
    );
    assert.equal(run.code, 1);
    const runId = await readRecordedRunId(cwd);
    await markUnexpectedTestImport(cwd, 'example.ts');
    return runId;
}

async function assertMissingAttachment(
    assert: TestScope['assert'],
    cwd: string,
    runtimeStateDir: string
): Promise<void> {
    await rm(path.join(runtimeStateDir, 'attachment.bin'));
    const before = await snapshotRuntimeState(runtimeStateDir);
    assert.partialDeepEqual(await inspectRun({ runtimeStateDir, runId: 'retained' }), {
        kind: 'detailed',
        artifacts: [ {
            availability: 'unavailable',
            files: [ { path: '.overkill/attachment.bin', availability: 'unavailable' } ]
        }, {
            availability: 'not-recorded'
        }, {
            availability: 'available'
        } ]
    });
    const missing = await execute(process.execPath, [ binary, 'history', 'show', 'retained' ], { cwd });
    assert.deepEqual([ missing.code, missing.stderr ], [ 0, '' ]);
    assert.includes(missing.stdout, 'attachment.bin (unavailable)');
    assert.deepEqual(await snapshotRuntimeState(runtimeStateDir), before);
}

export const testNode = suite('history show', [
    test('show reports a real recorded failure without replaying it', async function (scope) {
        await inHistoryProject(async function showFailure(cwd) {
            const runId = await recordFailureThenReplaceSource(scope.assert, cwd, [ 'broken' ]);
            const runtimeStateDir = path.join(cwd, '.overkill');
            await mkdir(path.join(runtimeStateDir, 'history.lock'));
            const before = await snapshotRuntimeState(runtimeStateDir);
            await assertRecordedFailure(scope.assert, runtimeStateDir, runId);
            const [ shown, caseHistory ] = await Promise.all([
                execute(process.execPath, [ binary, 'history', 'show', runId ], { cwd }),
                execute(process.execPath, [ binary, 'history', 'case', '--file', 'example.ts', '--title', 'broken' ], {
                    cwd
                })
            ]);
            assertHistoricalFailureOutput(scope.assert, runId, shown, caseHistory);
            const entries = await readdir(cwd);
            scope.assert.false(entries.includes('test-imported'));
            scope.assert.deepEqual(await snapshotRuntimeState(runtimeStateDir), before);
        });
        return scope.assert.collect();
    }),
    test('groups recorded failures while preserving every typed occurrence', async function (scope: TestScope) {
        await inHistoryProject(async function showGroupedFailures(cwd) {
            const runId = await recordFailureThenReplaceSource(scope.assert, cwd, [ 'first', 'second' ]);
            const runtimeStateDir = path.join(cwd, '.overkill');
            const before = await snapshotRuntimeState(runtimeStateDir);
            const [ shown, inspection ] = await Promise.all([
                execute(process.execPath, [ binary, 'history', 'show', runId ], { cwd }),
                inspectRun({ runtimeStateDir, runId })
            ]);
            scope.assert.deepEqual([ shown.code, shown.stdout.includes('occurrences=2 omitted-members=0') ], [
                0,
                true
            ]);
            const outcomes = inspection.kind === 'detailed' ? inspection.result?.perTest ?? [] : [];
            const entries = await readdir(cwd);
            scope.assert.deepEqual(
                outcomes.map(function (entry) {
                    return entry.outcome?.kind;
                }),
                [ 'fail', 'fail' ]
            );
            scope.assert.false(entries.includes('test-imported'));
            scope.assert.deepEqual(await snapshotRuntimeState(runtimeStateDir), before);
        });
        return scope.assert.collect();
    }),
    test('show reads retained evidence without updating records or the index', async function (scope) {
        await inHistoryProject(async function showRun(cwd) {
            const fixture = await prepareInspection(cwd);
            const { runtimeStateDir } = fixture;
            const inspection = await inspectRun({ runtimeStateDir, runId: 'retained' });
            if (inspection.kind !== 'detailed') {
                throw new Error('Expected detailed evidence.');
            }
            scope.assert.equal(inspection.result?.summary.passed, 2);
            await assertPresentInspection(scope.assert, cwd, fixture, inspection);
            await assertMissingAttachment(scope.assert, cwd, runtimeStateDir);
        });
        return scope.assert.collect();
    }),
    test('show rejects missing IDs and unsupported records', async function (scope) {
        await inHistoryProject(async function rejectRequests(cwd) {
            const absentId = await execute(process.execPath, [ binary, 'history', 'show' ], { cwd });
            scope.assert.equal(absentId.code, 3);
            const { file } = await prepareInspection(cwd);
            await writeFile(file, JSON.stringify({ version: 99 }));
            const unsupported = await execute(process.execPath, [ binary, 'history', 'show', 'retained' ], { cwd });
            scope.assert.equal(unsupported.code, 2);
            scope.assert.includes(unsupported.stderr, 'Unsupported run record schema version 99');
        });
        return scope.assert.collect();
    })
]);
