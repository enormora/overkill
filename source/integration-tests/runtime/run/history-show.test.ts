import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { suite, test, type TestScope } from '@overkill-dev/test';
import { workIdentityKey } from '../../../engine/identity.ts';
import { inspectRun, type RunInspection, type RunInspectionQuery } from '../../../packages/run/run.entry-point.ts';
import {
    type CommandOutput,
    execute,
    historyTestBinary as binary,
    inHistoryProject,
    markUnexpectedTestImport,
    snapshotRuntimeState
} from '../../../test-support/history-cli-fixture.ts';
import { historyWork } from '../../../test-support/history-record-fixture.ts';
import {
    prepareInspection,
    prepareProfileInspection,
    readRecordedRunId,
    writeFailingTest
} from '../../../test-support/history-show-fixture.ts';

type InspectionTarget = { readonly runtimeStateDir: string; readonly runId: string; };

const inspectionQuery: RunInspectionQuery = {
    work: [],
    attempts: [],
    failures: [],
    sections: [ 'summary', 'diagnostics', 'diffs', 'output', 'artifacts' ],
    limit: 100,
    maxBytes: 32_768,
    cursor: null
};

const profileInspectionQuery: RunInspectionQuery = {
    ...inspectionQuery,
    work: [ historyWork ],
    sections: [ 'artifacts' ],
    limit: 1
};

async function readProfileContinuation(assert: TestScope['assert'], request: InspectionTarget): Promise<string> {
    const first = await inspectRun({ ...request, query: profileInspectionQuery });
    if (first.kind === 'unavailable' || first.nextCursor === null) {
        throw new Error('Expected a continuation for the second profile omission.');
    }
    assert.partialDeepEqual(first, {
        entries: [ {
            kind: 'benchmark-profile-omission',
            work: historyWork,
            profile: 'cpu',
            status: 'incomplete',
            cause: 'storage-limit',
            reason: 'Profile exceeded the remaining artifact storage limit.'
        } ],
        recordKind: 'merged',
        omittedMatches: 1
    });
    return first.nextCursor;
}

async function assertContinuedProfileOmission(
    assert: TestScope['assert'],
    cwd: string,
    request: InspectionTarget,
    cursor: string
): Promise<void> {
    const args = [
        binary,
        'history',
        'show',
        request.runId,
        '--work',
        workIdentityKey(historyWork),
        '--section',
        'artifacts',
        '--limit',
        '1'
    ];
    const query = profileInspectionQuery;
    const [ shown, continued, second, attempted, failed ] = await Promise.all([
        execute(process.execPath, args, { cwd }),
        execute(process.execPath, [ ...args, '--cursor', cursor ], { cwd }),
        inspectRun({ ...request, query: { ...query, cursor } }),
        inspectRun({ ...request, query: { ...query, attempts: [ 0 ] } }),
        inspectRun({ ...request, query: { ...query, failures: [ 'a'.repeat(64) ] } })
    ]);
    assert.deepEqual([ shown.code, continued.code ], [ 0, 0 ]);
    assert.includes(shown.stdout, 'incomplete (storage limit)');
    assert.includes(continued.stdout, 'unavailable: Profiler unsupported.');
    assert.partialDeepEqual(second, {
        entries: [ {
            kind: 'benchmark-profile-omission',
            profile: 'heap',
            status: 'unavailable',
            cause: 'other'
        } ],
        nextCursor: null
    });
    for (const excluded of [ attempted, failed ]) {
        assert.partialDeepEqual(excluded, { entries: [], sections: { artifacts: 'empty' } });
    }
}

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
    const diff = inspection.kind === 'detailed'
        ? inspection.entries.find(function select(entry) {
            return entry.kind === 'diff';
        })
        : undefined;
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

function assertTypedEvidence(
    assert: TestScope['assert'],
    inspection: Exclude<RunInspection, { readonly kind: 'unavailable'; }>
): void {
    const first = inspection.entries[0];
    if (first?.kind !== 'summary') {
        throw new Error('Expected the run summary first.');
    }
    assert.partialDeepEqual(first, { kind: 'summary', value: { passed: 2 } });
    assert.partialDeepEqual(
        inspection.entries.filter(function select(entry) {
            return entry.kind === 'artifact';
        }),
        [ {
            omission: 'interrupted',
            availability: 'available',
            files: [ { path: '.overkill/attachment.bin', availability: 'available' } ]
        }, { omission: 'byte-limit', availability: 'not-recorded', files: [] } ]
    );
    const output = inspection.entries.find(function select(entry) {
        return entry.kind === 'output';
    });
    const error = inspection.entries.find(function select(entry) {
        return entry.kind === 'runner-error';
    });
    if (output === undefined || error === undefined) {
        throw new Error('Expected retained output and the run-scoped error.');
    }
    assert.partialDeepEqual({ output, error }, {
        output: { value: { text: 'retained text', truncated: true } },
        error: { error: { message: 'retained run error' } }
    });
}

async function assertPresentInspection(
    assert: TestScope['assert'],
    cwd: string,
    fixture: Awaited<ReturnType<typeof prepareInspection>>
): Promise<void> {
    const { file, index, source } = fixture;
    const show = await execute(process.execPath, [
        binary,
        'history',
        'show',
        'retained',
        '--section',
        'summary',
        '--section',
        'diagnostics',
        '--section',
        'output',
        '--section',
        'artifacts'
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
        runtimeStateDir,
        runId: 'retained',
        query: { ...inspectionQuery, sections: [ 'artifacts' ] }
    });
    assert.partialDeepEqual(page, {
        kind: 'detailed',
        entries: [ {
            availability: 'unavailable',
            files: [ { path: '.overkill/attachment.bin', availability: 'unavailable' } ]
        }, { availability: 'not-recorded' } ]
    });
    const missing = await execute(
        process.execPath,
        [ binary, 'history', 'show', 'retained', '--section', 'artifacts' ],
        { cwd }
    );
    assert.deepEqual([ missing.code, missing.stderr ], [ 0, '' ]);
    assert.includes(missing.stdout, 'attachment.bin (unavailable)');
    assert.deepEqual(await snapshotRuntimeState(runtimeStateDir), before);
}

async function assertSelectedFailureOutput(
    assert: TestScope['assert'],
    cwd: string,
    runId: string,
    key: string
): Promise<void> {
    const projected = await execute(process.execPath, [
        binary,
        'history',
        'show',
        runId,
        '--attempt',
        '0',
        '--failure',
        key,
        '--section',
        'diagnostics'
    ], { cwd });
    assert.equal(projected.code, 0);
    assert.includes(projected.stdout, key);
    assert.false(projected.stdout.includes('occurrences=2'));
}

type InspectionTarget = { readonly runtimeStateDir: string; readonly runId: string; };
type InspectionProject = InspectionTarget & { readonly cwd: string; };

async function assertSelectedFailure(
    assert: TestScope['assert'],
    project: InspectionProject,
    inspection: RunInspection
): Promise<void> {
    const { cwd, runtimeStateDir, runId } = project;
    const outcomes = inspection.kind === 'detailed'
        ? inspection.entries.filter(function select(entry) {
            return entry.kind === 'failure';
        })
        : [];
    assert.deepEqual(
        outcomes.map(function readKind(entry) {
            return entry.failureKind;
        }),
        [ 'assertion', 'assertion' ]
    );
    const selected = outcomes[0];
    if (selected?.owner.kind !== 'work') {
        throw new Error('Expected a selectable recorded work failure.');
    }
    const query: RunInspectionQuery = {
        ...inspectionQuery,
        work: [ selected.owner.work ],
        attempts: [ 0 ],
        failures: [ selected.key ],
        sections: [ 'diagnostics', 'diffs' ]
    };
    const page = await inspectRun({ runtimeStateDir, runId, query });
    assert.partialDeepEqual(page, {
        entries: [ { kind: 'failure', key: selected.key }, { kind: 'diff', key: selected.key } ]
    });
    await assertSelectedFailureOutput(assert, cwd, runId, selected.key);
}

async function assertCliContinuation(
    assert: TestScope['assert'],
    cwd: string,
    args: readonly string[],
    fixture: Awaited<ReturnType<typeof prepareInspection>>
): Promise<void> {
    const second = await execute(process.execPath, args, { cwd });
    assert.equal(second.code, 0);
    assert.includes(second.stdout, 'stdout [run] (capture truncated) retained text');
    assert.false(second.stdout.includes('Continue with'));
    const mismatch = await execute(process.execPath, [ ...args, '--attempt', '0' ], { cwd });
    assert.equal(mismatch.code, 3);
    await writeFile(fixture.file, `${fixture.source}\n`);
    const stale = await execute(process.execPath, args, { cwd });
    assert.equal(stale.code, 3);
    assert.includes(stale.stderr, 'cursor is stale');
}

async function assertTypedContinuation(
    assert: TestScope['assert'],
    request: InspectionTarget,
    query: RunInspectionQuery
): Promise<void> {
    const next = await inspectRun({ ...request, query });
    assert.partialDeepEqual(next, {
        entries: [ { kind: 'output' } ],
        omittedMatches: 0,
        nextCursor: null
    });
}

async function assertCliBudget(assert: TestScope['assert'], cwd: string, maxBytes: number): Promise<void> {
    const shown = await execute(
        process.execPath,
        [ binary, 'history', 'show', 'retained', '--section', 'output', '--max-bytes', '640' ],
        { cwd }
    );
    assert.equal(shown.code, 0);
    assert.includes(shown.stdout, 'omitted by the response byte limit');
    assert.true(Buffer.byteLength(shown.stdout) <= maxBytes);
    const tiny = await execute(
        process.execPath,
        [ binary, 'history', 'show', 'retained', '--max-bytes', '1' ],
        { cwd }
    );
    assert.equal(tiny.code, 3);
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
            await assertSelectedFailure(scope.assert, { cwd, runtimeStateDir, runId }, inspection);
            const entries = await readdir(cwd);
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
            assertTypedEvidence(scope.assert, inspection);
            await assertPresentInspection(scope.assert, cwd, fixture);
            await assertMissingAttachment(scope.assert, cwd, runtimeStateDir);
        });
        return scope.assert.collect();
    }),
    test('continues the same projected snapshot through the API and CLI', async function (scope) {
        await inHistoryProject(async function continueInspection(cwd) {
            const fixture = await prepareInspection(cwd);
            const query: RunInspectionQuery = { ...inspectionQuery, sections: [ 'summary', 'output' ], limit: 1 };
            const request = { runtimeStateDir: fixture.runtimeStateDir, runId: 'retained' };
            const first = await inspectRun({ ...request, query });
            if (first.kind === 'unavailable' || first.nextCursor === null) {
                throw new Error('Expected a continuation for the retained output.');
            }
            scope.assert.partialDeepEqual(first, {
                entries: [ { kind: 'summary' } ],
                omittedMatches: 1,
                sections: { artifacts: 'query-excluded' }
            });
            const args = [
                binary,
                'history',
                'show',
                'retained',
                '--section',
                'output',
                '--section',
                'summary',
                '--limit',
                '1',
                '--cursor',
                first.nextCursor
            ];
            await assertTypedContinuation(scope.assert, request, { ...query, cursor: first.nextCursor });
            await assertCliContinuation(scope.assert, cwd, args, fixture);
        });
        return scope.assert.collect();
    }),
    test('pages recorded profile omissions for the selected work', async function (scope) {
        await inHistoryProject(async function inspectProfileOmissions(cwd) {
            const { runtimeStateDir } = await prepareProfileInspection(cwd);
            await markUnexpectedTestImport(cwd, historyWork.case.file);
            const before = await snapshotRuntimeState(runtimeStateDir);
            const request = { runtimeStateDir, runId: 'retained' };
            const cursor = await readProfileContinuation(scope.assert, request);
            await assertContinuedProfileOmission(scope.assert, cwd, request, cursor);
            const entries = await readdir(cwd);
            scope.assert.false(entries.includes('test-imported'));
            scope.assert.deepEqual(await snapshotRuntimeState(runtimeStateDir), before);
        });
        return scope.assert.collect();
    }),
    test('advances past output too large for the response budget', async function (scope) {
        await inHistoryProject(async function showOversizedOutput(cwd) {
            const { runtimeStateDir, file, source } = await prepareInspection(cwd);
            const largeOutput = '🧪\u{1B}'.repeat(1024);
            await writeFile(
                file,
                source.replace('retained text', function () {
                    return JSON.stringify(largeOutput).slice(1, -1);
                })
            );
            const request = { runtimeStateDir, runId: 'retained' };
            const query: RunInspectionQuery = { ...inspectionQuery, sections: [ 'output' ], maxBytes: 640 };
            const result = await inspectRun({ ...request, query });
            scope.assert.partialDeepEqual(result, {
                entries: [ { kind: 'response-truncated', section: 'output' } ],
                omittedMatches: 0,
                nextCursor: null
            });
            scope.assert.true(Buffer.byteLength(JSON.stringify(result)) <= query.maxBytes);
            await assertCliBudget(scope.assert, cwd, query.maxBytes);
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
