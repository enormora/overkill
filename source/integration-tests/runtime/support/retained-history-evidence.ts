import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { compareRuns, inspectCaseHistory, inspectRun } from '../../../packages/run/run.entry-point.ts';
import { matchingCaseIds, snapshotRuntimeState } from '../../../test-support/history-cli-fixture.ts';
import { historyWork } from '../../../test-support/history-record-fixture.ts';
import { executeOverkillCommand } from '../../../test-support/overkill-command-fixture.ts';

const prunedCaseArgs = [ 'history', 'case', '--scope', 'project', '--file', 'test.ts', '--title', 'example' ] as const;

export const assertMatchingCases = defineCompositeAssertion({
    name: 'matching cases',
    async assert(check, runtimeStateDir: string, stdout: string) {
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
        return check.group([
            check.deepEqual(
                rendered.map(function identity(entry) {
                    return entry.caseId;
                }),
                matchingCaseIds
            ),
            check.deepEqual(
                rendered.map(function body(entry) {
                    return entry.body;
                }),
                expected
            )
        ]);
    }
});

export const assertMergedInspection = defineCompositeAssertion({
    name: 'merged inspection',
    async assert(check, cwd: string, runtimeStateDir: string) {
        const merged = await inspectRun({
            runtimeStateDir,
            runId: 'merged',
            query: {
                work: [],
                attempts: [],
                failures: [],
                sections: [ 'facts' ],
                limit: 1,
                maxBytes: 32_768,
                cursor: null
            }
        });
        const shown = await executeOverkillCommand([ 'history', 'show', 'merged' ], { cwd });
        return check.group([
            check.partialDeepEqual(merged, {
                kind: 'detailed',
                recordKind: 'merged',
                entries: [ { kind: 'facts', name: 'lineage', value: [ { id: 'shard', path: 'shard.json' } ] } ]
            }),
            check.equal(shown.code, 0),
            check.includes(shown.stdout, 'Historical run merged (merged) completed')
        ]);
    }
});

export const assertPrunedDetails = defineCompositeAssertion({
    name: 'pruned details',
    async assert(check, cwd: string, runtimeStateDir: string) {
        const history = await inspectCaseHistory({ runtimeStateDir, scope: 'project', caseId: historyWork.case });
        const [ shown, pruned ] = await Promise.all([
            executeOverkillCommand([ 'history', 'show', 'completed' ], { cwd }),
            executeOverkillCommand(prunedCaseArgs, { cwd })
        ]);
        return check.group([
            check.partialDeepEqual(await inspectRun({ runtimeStateDir, runId: 'completed' }), {
                kind: 'compact',
                detailAvailability: 'pruned'
            }),
            check.partialDeepEqual(history, {
                kind: 'recorded',
                observations: [ { runId: 'completed', status: 'passed', detailAvailability: 'pruned' } ]
            }),
            check.deepEqual(
                [
                    shown.code,
                    shown.stdout.includes('Detailed evidence: pruned.'),
                    pruned.code,
                    pruned.stdout.includes('\tpassed\tpruned')
                ],
                [ 0, true, 0, true ]
            )
        ]);
    }
});

export const assertPrunedComparison = defineCompositeAssertion({
    name: 'pruned comparison',
    async assert(check, cwd: string, runtimeStateDir: string) {
        const comparison = await compareRuns({ runtimeStateDir, beforeId: 'completed', afterId: 'completed' });
        const compared = await executeOverkillCommand([ 'history', 'compare', 'completed', 'completed' ], { cwd });
        return check.group([
            check.deepEqual(comparison, {
                kind: 'unavailable',
                sides: [
                    { side: 'before', runId: 'completed', reason: 'pruned' },
                    { side: 'after', runId: 'completed', reason: 'pruned' }
                ]
            }),
            check.deepEqual([ compared.code, compared.stdout ], [ 2, '' ]),
            check.includes(compared.stderr, 'detailed result unavailable (pruned)')
        ]);
    }
});

export const assertRetainedSummary = defineCompositeAssertion({
    name: 'retained summary',
    async assert(check, cwd: string, runtimeStateDir: string) {
        const afterRemoval = await snapshotRuntimeState(runtimeStateDir);
        const [ summary, unavailable, unknown ] = await Promise.all([
            executeOverkillCommand([ 'history', 'show', 'completed' ], { cwd }),
            executeOverkillCommand(prunedCaseArgs, { cwd }),
            executeOverkillCommand([ 'history', 'show', 'unknown' ], { cwd })
        ]);
        return check.group([
            check.partialDeepEqual(await inspectRun({ runtimeStateDir, runId: 'completed' }), {
                kind: 'summary',
                detailAvailability: 'unavailable',
                entries: [ { kind: 'summary', value: { id: 'completed', status: 'passed' } } ]
            }),
            check.deepEqual(
                [
                    summary.code,
                    summary.stdout.includes('Historical run completed passed'),
                    unavailable.code,
                    unavailable.stdout.includes('\tpassed\tunavailable'),
                    unknown.code,
                    unknown.stderr.includes('Run unknown is unavailable.')
                ],
                [ 0, true, 0, true, 2, true ]
            ),
            check.deepEqual(await snapshotRuntimeState(runtimeStateDir), afterRemoval)
        ]);
    }
});
