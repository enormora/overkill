import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { suite, test, type TestScope } from '@overkill-dev/test';
import { inspectRun, type RunInspection, type RunInspectionQuery } from '../../../packages/run/run.entry-point.ts';
import {
    type CommandOutput,
    execute,
    historyTestBinary as binary,
    inHistoryProject,
    markUnexpectedTestImport,
    snapshotRuntimeState
} from '../../../test-support/history-cli-fixture.ts';
import { prepareInspection, readRecordedRunId, writeFailingTest } from '../../../test-support/history-show-fixture.ts';

const inspectionQuery: RunInspectionQuery = {
    work: [], attempts: [], failures: [], sections: [ 'summary', 'diagnostics', 'diffs', 'output', 'artifacts' ],
    limit: 100, maxBytes: 32_768, cursor: null
};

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
    const inspection = await inspectRun({ runtimeStateDir, runId, query: inspectionQuery });
    const diff = inspection.kind === 'detailed' ? inspection.entries.find(entry => entry.kind === 'diff') : undefined;
    if (diff === undefined) {
        throw new Error('Expected the projected structured diff.');
    }
    assert.partialDeepEqual(diff, {
        owner: { kind: 'work', work: { case: { title: 'broken' } }, attempt: 0 },
        check: {
            diff: {
                kind: 'object',
                operations: [ {
                    operation: 'replace',
                    path: [ { kind: 'property', key: { kind: 'string', value: 'nested' } } ],
                    from: { kind: 'number', value: 1 },
                    to: { kind: 'number', value: 2 }
                } ]
            }
        }
    });
}

async function assertPresentInspection(
    assert: TestScope['assert'],
    cwd: string,
    fixture: Awaited<ReturnType<typeof prepareInspection>>,
    inspection: Exclude<RunInspection, { readonly kind: 'unavailable'; }>
): Promise<void> {
    const { file, index, source } = fixture;
    assert.partialDeepEqual(inspection.entries.filter(entry => entry.kind === 'artifact'), [ {
        omission: 'interrupted', availability: 'available',
        files: [ { path: '.overkill/attachment.bin', availability: 'available' } ]
    }, { omission: 'byte-limit', availability: 'not-recorded', files: [] } ]);
    const output = inspection.entries.find(entry => entry.kind === 'output');
    const error = inspection.entries.find(entry => entry.kind === 'runner-error');
    if (output === undefined || error === undefined) {
        throw new Error('Expected retained output and the run-scoped error.');
    }
    assert.partialDeepEqual(output, {
        value: { text: 'retained text', truncated: true }
    });
    assert.partialDeepEqual(error, {
        error: { message: 'retained run error' }
    });
    const show = await execute(process.execPath, [
        binary, 'history', 'show', 'retained', '--section', 'summary', '--section', 'diagnostics',
        '--section', 'output', '--section', 'artifacts'
    ], { cwd });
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
    const page = await inspectRun({
        runtimeStateDir, runId: 'retained', query: { ...inspectionQuery, sections: [ 'artifacts' ] }
    });
    assert.partialDeepEqual(page, { kind: 'detailed', entries: [ {
        availability: 'unavailable',
        files: [ { path: '.overkill/attachment.bin', availability: 'unavailable' } ]
    }, { availability: 'not-recorded' } ] });
    const missing = await execute(
        process.execPath, [ binary, 'history', 'show', 'retained', '--section', 'artifacts' ], { cwd }
    );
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
            const outcomes = inspection.kind === 'detailed' ? inspection.entries.filter(entry => entry.kind === 'failure') : [];
            const selected = outcomes[0];
            if (selected === undefined || selected.owner.kind !== 'work') {
                throw new Error('Expected a selectable recorded work failure.');
            }
            const query: RunInspectionQuery = {
                ...inspectionQuery, work: [ selected.owner.work ], attempts: [ 0 ],
                failures: [ selected.key ], sections: [ 'diagnostics', 'diffs' ]
            };
            const page = await inspectRun({ runtimeStateDir, runId, query });
            scope.assert.partialDeepEqual(page, {
                entries: [ { kind: 'failure', key: selected.key }, { kind: 'diff', key: selected.key } ]
            });
            const projected = await execute(process.execPath, [
                binary, 'history', 'show', runId, '--attempt', '0', '--failure', selected.key,
                '--section', 'diagnostics'
            ], { cwd });
            scope.assert.equal(projected.code, 0);
            scope.assert.includes(projected.stdout, selected.key);
            scope.assert.false(projected.stdout.includes('occurrences=2'));
            const entries = await readdir(cwd);
            scope.assert.deepEqual(
                outcomes.map(function (entry) {
                    return entry.failureKind;
                }),
                [ 'assertion', 'assertion' ]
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
            const inspection = await inspectRun({ runtimeStateDir, runId: 'retained', query: inspectionQuery });
            if (inspection.kind !== 'detailed') {
                throw new Error('Expected detailed evidence.');
            }
            const first = inspection.entries[0];
            if (first?.kind !== 'summary') {
                throw new Error('Expected the run summary first.');
            }
            scope.assert.partialDeepEqual(first, { kind: 'summary', value: { passed: 2 } });
            await assertPresentInspection(scope.assert, cwd, fixture, inspection);
            await assertMissingAttachment(scope.assert, cwd, runtimeStateDir);
        });
        return scope.assert.collect();
    }),
    test('continues the same projected snapshot through the API and CLI', async function (scope) {
        await inHistoryProject(async function continueInspection(cwd) {
            const { runtimeStateDir, file, source } = await prepareInspection(cwd);
            const query: RunInspectionQuery = { ...inspectionQuery, sections: [ 'summary', 'output' ], limit: 1 };
            const request = { runtimeStateDir, runId: 'retained' };
            const first = await inspectRun({ ...request, query });
            if (first.kind === 'unavailable' || first.nextCursor === null) {
                throw new Error('Expected a continuation for the retained output.');
            }
            scope.assert.deepEqual(first.entries.map(entry => entry.kind), [ 'summary' ]);
            scope.assert.deepEqual([ first.omittedMatches, first.sections.artifacts ], [ 1, 'query-excluded' ]);
            const args = [ binary, 'history', 'show', 'retained', '--section', 'output', '--section', 'summary',
                '--limit', '1', '--cursor', first.nextCursor ];
            const second = await execute(process.execPath, args, { cwd });
            scope.assert.equal(second.code, 0);
            scope.assert.includes(second.stdout, 'stdout [run] (capture truncated) retained text');
            scope.assert.false(second.stdout.includes('Continue with'));
            const next = await inspectRun({ ...request, query: { ...query, cursor: first.nextCursor } });
            scope.assert.partialDeepEqual(next, { entries: [ { kind: 'output' } ], omittedMatches: 0, nextCursor: null });
            const mismatch = await execute(process.execPath, [ ...args, '--attempt', '0' ], { cwd });
            scope.assert.equal(mismatch.code, 3);
            await writeFile(file, source + '\n');
            const stale = await execute(process.execPath, args, { cwd });
            scope.assert.equal(stale.code, 3);
            scope.assert.includes(stale.stderr, 'cursor is stale');
        });
        return scope.assert.collect();
    }),
    test('advances past output too large for the response budget', async function (scope) {
        await inHistoryProject(async function showOversizedOutput(cwd) {
            const { runtimeStateDir, file, source } = await prepareInspection(cwd);
            const largeOutput = '🧪\u001b'.repeat(1_024);
            await writeFile(file, source.replace('retained text', JSON.stringify(largeOutput).slice(1, -1)));
            const request = { runtimeStateDir, runId: 'retained' };
            const query: RunInspectionQuery = { ...inspectionQuery, sections: [ 'output' ], maxBytes: 640 };
            const result = await inspectRun({ ...request, query });
            scope.assert.partialDeepEqual(result, {
                entries: [ { kind: 'response-truncated', section: 'output' } ], omittedMatches: 0, nextCursor: null
            });
            scope.assert.true(Buffer.byteLength(JSON.stringify(result)) <= query.maxBytes);
            const shown = await execute(
                process.execPath, [ binary, 'history', 'show', 'retained', '--section', 'output', '--max-bytes', '640' ],
                { cwd }
            );
            scope.assert.equal(shown.code, 0);
            scope.assert.includes(shown.stdout, 'omitted by the response byte limit');
            scope.assert.true(Buffer.byteLength(shown.stdout) <= query.maxBytes);
            const tiny = await execute(
                process.execPath, [ binary, 'history', 'show', 'retained', '--max-bytes', '1' ], { cwd }
            );
            scope.assert.equal(tiny.code, 3);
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
