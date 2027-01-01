import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { workIdentityKey } from '../../../test-backbone/identity.ts';
import {
    inspectRun,
    type RunInspection,
    type RunInspectionQuery
} from '../../../packages/run/run.entry-point.ts';
import { snapshotRuntimeState } from '../../../test-support/history-cli-fixture.ts';
import { historyWork } from '../../../test-support/history-record-fixture.ts';
import type { prepareInspection } from '../../../test-support/history-show-fixture.ts';
import { executeOverkillCommand, type CommandOutput } from '../../../test-support/overkill-command-fixture.ts';

type InspectionTarget = { readonly runtimeStateDir: string; readonly runId: string; };

export const inspectionQuery: RunInspectionQuery = {
    work: [],
    attempts: [],
    failures: [],
    sections: [ 'summary', 'diagnostics', 'diffs', 'output', 'artifacts' ],
    limit: 100,
    maxBytes: 32_768,
    cursor: null
};

export const profileInspectionQuery: RunInspectionQuery = {
    ...inspectionQuery,
    work: [ historyWork ],
    sections: [ 'artifacts' ],
    limit: 1
};

export const assertRecordedFailure = defineCompositeAssertion({
    name: 'recorded failure',
    async assert(check, runtimeStateDir: string, runId: string) {
        const inspection = await inspectRun({ runtimeStateDir, runId, query: inspectionQuery });
        const diff = inspection.kind === 'detailed'
            ? inspection.entries.find(function select(entry) {
                return entry.kind === 'diff';
            })
            : undefined;
        if (diff === undefined) {
            throw new Error('Expected the projected structured diff.');
        }
        return check.group([
            check.partialDeepEqual(diff, {
                owner: { kind: 'work', work: { case: { title: 'broken' } }, attempt: 0 },
                check: {
                    diff: {
                        kind: 'partial',
                        preview: {
                            kind: 'object',
                            operations: [ {
                                operation: 'replace',
                                path: [ { kind: 'property', key: { kind: 'string', value: 'nested' } } ],
                                from: { kind: 'number', value: 1 },
                                to: { kind: 'number', value: 2 }
                            } ]
                        },
                        omission: { stage: 'serialization', reason: 'collection-diff', limit: null }
                    }
                }
            })
        ]);
    }
});

export const assertHistoricalFailureOutput = defineCompositeAssertion({
    name: 'historical failure output',
    assert(check, runId: string, shown: CommandOutput, caseHistory: CommandOutput) {
        return check.group([
            check.deepEqual([ shown.code, caseHistory.code ], [ 0, 0 ]),
            check.deepEqual(
                [
                    shown.stdout.includes('attempt 0'),
                    shown.stdout.includes('nested'),
                    shown.stdout.includes('selected=1 completed=1 unfinished=0 passed=0 failed=1')
                ],
                [ true, true, true ]
            ),
            check.deepEqual(
                [
                    caseHistory.stdout.includes('Passed 0, failed 1, skipped 0, inconclusive 0'),
                    caseHistory.stdout.includes('\tfailed\tavailable'),
                    shown.stdout.includes(`Historical run ${runId} (single) completed`)
                ],
                [ true, true, true ]
            )
        ]);
    }
});

export const assertTypedEvidence = defineCompositeAssertion({
    name: 'typed evidence',
    assert(check, inspection: Exclude<RunInspection, { readonly kind: 'unavailable'; }>) {
        const first = inspection.entries[0];
        if (first?.kind !== 'summary') {
            throw new Error('Expected the run summary first.');
        }
        const output = inspection.entries.find(function select(entry) {
            return entry.kind === 'output';
        });
        const error = inspection.entries.find(function select(entry) {
            return entry.kind === 'runner-error';
        });
        if (output === undefined || error === undefined) {
            throw new Error('Expected retained output and the run-scoped error.');
        }
        return check.group([
            check.partialDeepEqual(first, { kind: 'summary', value: { passed: 2 } }),
            check.partialDeepEqual(
                inspection.entries.filter(function select(entry) {
                    return entry.kind === 'artifact';
                }),
                [
                    {
                        omission: 'interrupted',
                        availability: 'available',
                        files: [ { path: '.overkill/attachment.bin', availability: 'available' } ]
                    },
                    { omission: 'byte-limit', availability: 'not-recorded', files: [] }
                ]
            ),
            check.partialDeepEqual(
                { output, error },
                {
                    output: { value: { text: 'retained text', truncated: true } },
                    error: { error: { message: 'retained run error' } }
                }
            )
        ]);
    }
});

export const assertPresentInspection = defineCompositeAssertion({
    name: 'present inspection',
    async assert(check, cwd: string, fixture: Awaited<ReturnType<typeof prepareInspection>>) {
        const { file, index, source } = fixture;
        const show = await executeOverkillCommand([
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
        return check.group([
            check.deepEqual(
                {
                    code: show.code,
                    header: show.stdout.includes('Historical run retained (single) completed'),
                    counts: show.stdout.includes('selected=2 completed=2 unfinished=0 passed=2'),
                    attachment: show.stdout.includes('attachment.bin (available)'),
                    record: await readFile(file, 'utf8'),
                    index: await readFile(index, 'utf8')
                },
                { code: 0, header: true, counts: true, attachment: true, record: source, index: 'corrupt index' }
            ),
            check.includes(show.stdout, 'runnerErrors=1 evidence=capture'),
            check.includes(show.stdout, 'stdout [run] (capture truncated) retained text'),
            check.includes(show.stdout, 'runner error [run] retained run error'),
            check.includes(show.stdout, 'artifact attachment [run] not-recorded (byte-limit)')
        ]);
    }
});

export const assertMissingAttachment = defineCompositeAssertion({
    name: 'missing attachment',
    async assert(check, cwd: string, runtimeStateDir: string) {
        await rm(path.join(runtimeStateDir, 'attachment.bin'));
        const before = await snapshotRuntimeState(runtimeStateDir);
        const page = await inspectRun({
            runtimeStateDir,
            runId: 'retained',
            query: { ...inspectionQuery, sections: [ 'artifacts' ] }
        });
        const missing = await executeOverkillCommand([ 'history', 'show', 'retained', '--section', 'artifacts' ], {
            cwd
        });
        return check.group([
            check.partialDeepEqual(page, {
                kind: 'detailed',
                entries: [
                    {
                        availability: 'unavailable',
                        files: [ { path: '.overkill/attachment.bin', availability: 'unavailable' } ]
                    },
                    { availability: 'not-recorded' }
                ]
            }),
            check.deepEqual([ missing.code, missing.stderr ], [ 0, '' ]),
            check.includes(missing.stdout, 'attachment.bin (unavailable)'),
            check.deepEqual(await snapshotRuntimeState(runtimeStateDir), before)
        ]);
    }
});

export const assertTypedContinuation = defineCompositeAssertion({
    name: 'typed continuation',
    async assert(check, request: InspectionTarget, query: RunInspectionQuery) {
        const next = await inspectRun({ ...request, query });
        return check.group([
            check.partialDeepEqual(next, {
                entries: [ { kind: 'output' } ],
                omittedMatches: 0,
                nextCursor: null
            })
        ]);
    }
});

export const assertContinuedProfileOmission = defineCompositeAssertion({
    name: 'continued profile omission',
    async assert(check, cwd: string, request: InspectionTarget, cursor: string) {
        const args = [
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
            executeOverkillCommand(args, { cwd }),
            executeOverkillCommand([ ...args, '--cursor', cursor ], { cwd }),
            inspectRun({ ...request, query: { ...query, cursor } }),
            inspectRun({ ...request, query: { ...query, attempts: [ 0 ] } }),
            inspectRun({ ...request, query: { ...query, failures: [ 'a'.repeat(64) ] } })
        ]);
        return check.group([
            check.deepEqual([ shown.code, continued.code ], [ 0, 0 ]),
            check.includes(shown.stdout, 'incomplete (storage limit)'),
            check.includes(continued.stdout, 'unavailable: Profiler unsupported.'),
            check.partialDeepEqual(second, {
                entries: [ {
                    kind: 'benchmark-profile-omission',
                    profile: 'heap',
                    status: 'unavailable',
                    cause: 'other'
                } ],
                nextCursor: null
            }),
            check.partialDeepEqual(
                [ attempted, failed ],
                [ { entries: [], sections: { artifacts: 'empty' } }, { entries: [], sections: { artifacts: 'empty' } } ]
            )
        ]);
    }
});

export const assertCliBudget = defineCompositeAssertion({
    name: 'CLI budget',
    async assert(check, cwd: string, maxBytes: number) {
        const shown = await executeOverkillCommand([
            'history',
            'show',
            'retained',
            '--section',
            'output',
            '--max-bytes',
            '640'
        ], { cwd });
        const tiny = await executeOverkillCommand([ 'history', 'show', 'retained', '--max-bytes', '1' ], { cwd });
        return check.group([
            check.equal(shown.code, 0),
            check.includes(shown.stdout, 'omitted by the response byte limit'),
            check.true(Buffer.byteLength(shown.stdout) <= maxBytes),
            check.equal(tiny.code, 3)
        ]);
    }
});
