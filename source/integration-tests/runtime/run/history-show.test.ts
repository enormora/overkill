import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { suite, test } from '@overkill-dev/test';

import { inspectRun, type RunInspectionQuery } from '../../../packages/run/run.entry-point.ts';
import {
    assertCliContinuation,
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
import {
    executeCheckoutOverkillBinary,
    executeOverkillCommand
} from '../../../test-support/overkill-command-fixture.ts';
import {
    assertCliBudget,
    assertContinuedProfileOmission,
    assertHistoricalFailureOutput,
    assertMissingAttachment,
    assertPresentInspection,
    assertRecordedFailure,
    assertTypedContinuation,
    assertTypedEvidence,
    inspectionQuery,
    profileInspectionQuery
} from '../support/history-show-evidence.ts';
import { assertRecordedMixedFailures } from '../support/mixed-failure-history.ts';

const cliTimeoutMilliseconds = 60_000;

async function recordFailureThenReplaceSource(
    cwd: string,
    titles: readonly string[],
    comparison: 'complete' | 'partial'
): Promise<string> {
    await writeFailingTest(cwd, titles, comparison);
    const run = await executeCheckoutOverkillBinary(
        [ 'run', '--profile', 'unit', '--record', 'example.ts' ],
        { cwd },
        cliTimeoutMilliseconds
    );
    if (run.code !== 1) {
        throw new Error(`Expected the recorded run to fail its tests, got exit code ${String(run.code)}.`);
    }
    const runId = await readRecordedRunId(cwd);
    await markUnexpectedTestImport(cwd, 'example.ts');
    return runId;
}

export const testNode = suite('history show', [
    test(
        'retains individual mixed failures and continues a selected diagnostic through the CLI',
        async function (scope) {
            await scope.assert(assertRecordedMixedFailures);
            return scope.assert.collect();
        }
    ),
    test('show reports a real recorded failure without replaying it', async function (scope) {
        await inHistoryProject(async function showFailure(cwd) {
            const runId = await recordFailureThenReplaceSource(cwd, [ 'broken' ], 'partial');
            const runtimeStateDir = path.join(cwd, '.overkill');
            await mkdir(path.join(runtimeStateDir, 'history.lock'));
            const before = await snapshotRuntimeState(runtimeStateDir);
            await scope.assert(assertRecordedFailure, runtimeStateDir, runId);
            const [ shown, caseHistory ] = await Promise.all([
                executeCheckoutOverkillBinary([ 'history', 'show', runId ], { cwd }, cliTimeoutMilliseconds),
                executeCheckoutOverkillBinary(
                    [ 'history', 'case', '--file', 'example.ts', '--title', 'broken' ],
                    { cwd },
                    cliTimeoutMilliseconds
                )
            ]);
            scope.assert(assertHistoricalFailureOutput, runId, shown, caseHistory);
            const entries = await readdir(cwd);
            scope.assert.false(entries.includes('test-imported'));
            scope.assert.deepEqual(await snapshotRuntimeState(runtimeStateDir), before);
        });
        return scope.assert.collect();
    }),
    test('groups recorded failures while preserving every typed occurrence', async function (scope) {
        await inHistoryProject(async function showGroupedFailures(cwd) {
            const runId = await recordFailureThenReplaceSource(cwd, [ 'first', 'second' ], 'complete');
            const runtimeStateDir = path.join(cwd, '.overkill');
            const before = await snapshotRuntimeState(runtimeStateDir);
            const [ shown, inspection ] = await Promise.all([
                executeOverkillCommand([ 'history', 'show', runId ], { cwd }),
                inspectRun({ runtimeStateDir, runId })
            ]);
            scope.assert.deepEqual(
                [ shown.code, shown.stdout.includes('occurrences=2 omitted-members=0') ],
                [ 0, true ]
            );
            const failures = (inspection.kind === 'detailed' ? inspection.entries : [])
                .filter(function failure(entry) {
                    return entry.kind === 'failure';
                })
                .map(function readKind(entry) {
                    return entry.failureKind;
                });
            scope.assert.deepEqual(failures, [ 'assertion', 'assertion' ]);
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
            scope.assert(assertTypedEvidence, inspection);
            await scope.assert(assertPresentInspection, cwd, fixture);
            await scope.assert(assertMissingAttachment, cwd, runtimeStateDir);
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
            await scope.assert(assertTypedContinuation, request, { ...query, cursor: first.nextCursor });
            await scope.assert(assertCliContinuation, cwd, args, fixture);
        });
        return scope.assert.collect();
    }),
    test('pages recorded profile omissions for the selected work', async function (scope) {
        await inHistoryProject(async function inspectProfileOmissions(cwd) {
            const { runtimeStateDir } = await prepareProfileInspection(cwd);
            await markUnexpectedTestImport(cwd, historyWork.case.file);
            const before = await snapshotRuntimeState(runtimeStateDir);
            const first = await inspectRun({ runtimeStateDir, runId: 'retained', query: profileInspectionQuery });
            if (first.kind === 'unavailable' || first.nextCursor === null) {
                throw new Error('Expected a continuation for the second profile omission.');
            }
            scope.assert.partialDeepEqual(first, {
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
            await scope.assert(
                assertContinuedProfileOmission,
                cwd,
                { runtimeStateDir, runId: 'retained' },
                first.nextCursor
            );
            const entries = await readdir(cwd);
            scope.assert.deepEqual(
                { imported: entries.includes('test-imported'), state: await snapshotRuntimeState(runtimeStateDir) },
                { imported: false, state: before }
            );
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
            await scope.assert(assertCliBudget, cwd, query.maxBytes);
        });
        return scope.assert.collect();
    }),
    test('show rejects missing IDs and unsupported records', async function (scope) {
        await inHistoryProject(async function rejectRequests(cwd) {
            const absentId = await executeOverkillCommand([ 'history', 'show' ], { cwd });
            scope.assert.equal(absentId.code, 3);
            const { file } = await prepareInspection(cwd);
            await writeFile(file, JSON.stringify({ version: 99 }));
            const unsupported = await executeOverkillCommand([ 'history', 'show', 'retained' ], { cwd });
            scope.assert.equal(unsupported.code, 2);
            scope.assert.includes(unsupported.stderr, 'Unsupported run record schema version 99');
        });
        return scope.assert.collect();
    })
]);
