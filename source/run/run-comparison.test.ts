import path from 'node:path';
import { suite, table, test } from '@overkill-dev/test';
import { completedHistoryRecord } from '../test-support/history-record-fixture.ts';
import { comparisonWork, recordsWithRetry } from '../test-support/run-comparison-fixture.ts';
import { workIdentityKey } from '../test-backbone/identity.ts';
import { reportRunComparison } from './history-compare-command.ts';
import { compareRetainedRuns } from './run-comparison.ts';
import type { RetainedRecordStore } from './run-inspection-record.ts';

function retainRecords(records: Readonly<Record<string, unknown>>): RetainedRecordStore {
    return {
        async read(file) {
            return JSON.stringify(records[path.basename(file, '.json')]);
        },
        async status(file) {
            if (!Object.hasOwn(records, path.basename(file, '.json'))) {
                throw Object.assign(new Error('File is missing.'), { code: 'ENOENT' });
            }
            return {
                isFile() {
                    return true;
                }
            };
        }
    };
}

const [ before, after ] = recordsWithRetry();
const chromium = { resource: 'browser process', components: [ { name: 'chromium', version: '140.0' } ] };
const newerChromium = { resource: 'browser process', components: [ { name: 'chromium', version: '141.0' } ] };
const firefox = { resource: 'other browser process', components: [ { name: 'firefox', version: '142.0' } ] };
const request = { runtimeStateDir: '/state', beforeId: 'before', afterId: 'after' };
const pruned = { ...completedHistoryRecord('pruned'), detail: 'compact', detailAvailability: 'pruned' };
const started = { ...after, id: 'started', status: 'started', result: null };
const interrupted = {
    ...after,
    id: 'interrupted',
    facts: null,
    request: { profile: 'unprepared', selection: { kind: 'none' } },
    seed: '11',
    identities: [],
    versions: null,
    result: { ...after.result, perTest: [] }
};

type ComparedRun = Extract<Awaited<ReturnType<typeof compareRetainedRuns>>, { readonly kind: 'compared'; }>;

type RetainedRun = typeof before;

async function compareSnapshots(previous: RetainedRun, current: RetainedRun): Promise<ComparedRun> {
    const comparison = await compareRetainedRuns(retainRecords({ before: previous, after: current }), request);
    if (comparison.kind !== 'compared') {
        throw new Error('Expected both retained snapshots to be available.');
    }
    return comparison;
}

async function comparedSnapshots(): Promise<ComparedRun> {
    return await compareSnapshots(before, after);
}

type ResourceVersions = RetainedRun['result']['resourceVersions'];

function withResourceVersions(run: RetainedRun, resourceVersions: ResourceVersions): RetainedRun {
    return { ...run, result: { ...run.result, resourceVersions } };
}

function resourceVersionConditions(comparison: ComparedRun): ComparedRun['conditions'] {
    return comparison.conditions.filter(function comparesResourceVersions(condition) {
        return condition.field === 'resourceVersions';
    });
}

export const testNode = suite('retained comparison policy', [
    test('distinguishes final transitions from unfinished work', async function (scope) {
        const comparison = await comparedSnapshots();
        const { regression, recovery, unfinished } = comparisonWork;
        scope.assert.partialDeepEqual(comparison, {
            newlyFailing: [ { workId: regression } ],
            recovered: [ { workId: recovery } ],
            unfinished: [ { workId: unfinished, before: { kind: 'observed' }, after: { kind: 'unfinished' } } ]
        });
        return scope.assert.collect();
    }),
    test('keeps runtime and workload variants as separate one-sided outcomes', async function (scope) {
        const comparison = await comparedSnapshots();
        const { runtimeVariant, workloadVariant, failedVariant, passingVariant } = comparisonWork;
        const observed = comparison.oneSided.map(function identity(entry) {
            return workIdentityKey(entry.workId);
        });
        scope.assert.deepEqual(
            observed,
            [ runtimeVariant, workloadVariant, failedVariant, passingVariant ].map(workIdentityKey)
        );
        return scope.assert.collect();
    }),
    test('compares recorded conditions and preserves unavailable metadata', async function (scope) {
        const comparison = await comparedSnapshots();
        const conditions = new Map(comparison.conditions.map(function condition(entry) {
            return [ entry.field, entry ];
        }));
        scope.assert.deepEqual(
            [
                conditions.get('seed'),
                conditions.get('runtimes')?.kind,
                conditions.get('workloads')?.kind,
                conditions.get('resourceVersions')?.kind,
                conditions.has('selectedIdentities')
            ],
            [ { field: 'seed', kind: 'changed', before: '42', after: '99' }, 'changed', 'changed', 'unknown', false ]
        );
        return scope.assert.collect();
    }),
    test('reports resource versions that differ', async function (scope) {
        const comparison = await compareSnapshots(
            withResourceVersions(before, [ chromium ]),
            withResourceVersions(after, [ newerChromium ])
        );
        scope.assert.deepEqual(resourceVersionConditions(comparison), [
            { field: 'resourceVersions', kind: 'changed', before: [ chromium ], after: [ newerChromium ] }
        ]);
        return scope.assert.collect();
    }),
    test('ignores the order of recorded resource versions', async function (scope) {
        const comparison = await compareSnapshots(
            withResourceVersions(before, [ chromium, firefox ]),
            withResourceVersions(after, [ firefox, chromium ])
        );
        scope.assert.deepEqual(resourceVersionConditions(comparison), []);
        return scope.assert.collect();
    }),
    test('keeps versions unknown for a run whose runtimes reported none', async function (scope) {
        const comparison = await compareSnapshots(before, withResourceVersions(after, [ chromium ]));
        scope.assert.deepEqual(resourceVersionConditions(comparison), [
            { field: 'resourceVersions', kind: 'unknown', before: null, after: [ chromium ] }
        ]);
        return scope.assert.collect();
    }),
    test('reports no version difference between runs without runtimes', async function (scope) {
        const comparison = await compareSnapshots({ ...after, id: before.id }, after);
        scope.assert.deepEqual(resourceVersionConditions(comparison), []);
        return scope.assert.collect();
    }),
    test('preserves skip and inconclusive transitions in comparison evidence', async function (scope) {
        const comparison = await comparedSnapshots();
        scope.assert.deepEqual(
            comparison.otherTransitions.map(function verdict(entry) {
                return entry.after.verdict;
            }),
            [ 'inconclusive', 'skip' ]
        );
        return scope.assert.collect();
    }),
    test('summarizes outcomes and unfinished work in the comparison report', async function (scope) {
        const report = reportRunComparison(await comparedSnapshots());
        scope.assert.true(report.stdoutLines.includes(
            'Newly failing 1, recovered 1, other transitions 2, one-sided 4, unfinished 1'
        ));
        return scope.assert.collect();
    }),
    test('compares a snapshot to itself without changing its unfinished work', async function (scope) {
        const comparison = await compareRetainedRuns(retainRecords({ after }), { ...request, beforeId: 'after' });
        scope.assert.equal(comparison.kind, 'compared');
        if (comparison.kind === 'compared') {
            scope.assert.deepEqual(comparison.unfinished, [ {
                workId: comparisonWork.unfinished,
                before: { kind: 'unfinished' },
                after: { kind: 'unfinished' }
            } ]);
            scope.assert.deepEqual(comparison.newlyFailing, []);
        }
        return scope.assert.collect();
    }),
    test('keeps unprepared facts unknown and uses the recorded request', async function (scope) {
        const comparison = await compareRetainedRuns(retainRecords({ before, interrupted }), {
            ...request,
            afterId: 'interrupted'
        });
        scope.assert.equal(comparison.kind, 'compared');
        if (comparison.kind === 'compared') {
            scope.assert.deepEqual(
                comparison.conditions.filter(function (condition) {
                    return condition.field === 'profile';
                }),
                [ { field: 'profile', kind: 'changed', before: 'microtest', after: 'unprepared' } ]
            );
            scope.assert.equal(
                comparison
                    .conditions
                    .find(function (condition) {
                        return condition.field === 'execution';
                    })
                    ?.after,
                null
            );
            scope.assert.equal(comparison.oneSided.length, before.result.perTest.length);
        }
        return scope.assert.collect();
    }),
    test('reports merged reference conditions', async function (scope) {
        const merged = {
            ...after,
            id: 'merged',
            kind: 'merged',
            lineage: [ { id: 'after', path: 'after.json' } ],
            facts: { ...after.facts, execution: { ...after.facts.execution, testFamily: 'benchmark' } }
        };
        const comparison = await compareRetainedRuns(retainRecords({ before, merged }), {
            ...request,
            afterId: 'merged'
        });
        scope.assert.true(
            reportRunComparison(comparison).stdoutLines.some(function (line) {
                return line.includes('conditions include merged reference facts');
            })
        );
        return scope.assert.collect();
    }),
    table({
        title: 'reports unavailable evidence on the affected sides',
        cases: [
            { beforeId: 'pruned', afterId: 'missing', reasons: [ 'pruned', 'unavailable' ] },
            { beforeId: 'missing', afterId: 'after', reasons: [ 'unavailable' ] },
            { beforeId: 'before', afterId: 'started', reasons: [ 'no-result' ] }
        ],
        caseTitle({ beforeId, afterId }) {
            return `${beforeId} to ${afterId}`;
        },
        async test(scope) {
            const { beforeId, afterId, reasons } = scope.parameters;
            const comparison = await compareRetainedRuns(retainRecords({ before, after, pruned, started }), {
                runtimeStateDir: request.runtimeStateDir,
                beforeId,
                afterId
            });
            scope.assert.equal(comparison.kind, 'unavailable');
            if (comparison.kind === 'unavailable') {
                scope.assert.deepEqual(
                    comparison.sides.map(function (side) {
                        return side.reason;
                    }),
                    reasons
                );
            }
            scope.assert.equal(reportRunComparison(comparison).exitCode, 2);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'rejects invalid requests and ambiguous or incompatible records',
        cases: [
            { afterId: 'invalid/id', message: 'Comparison requires explicit before and after run IDs.' },
            {
                afterId: 'duplicate',
                message:
                    'Cannot compare run duplicate: duplicate final outcomes for ["missing-test.ts",[],"regression",null].'
            },
            {
                afterId: 'unsupported',
                message:
                    'Cannot read run unsupported: Unsupported run record schema version 99. Use a compatible Overkill version.'
            }
        ],
        caseTitle({ afterId }) {
            return afterId;
        },
        async test(scope) {
            const duplicate = {
                ...after,
                id: 'duplicate',
                result: { ...after.result, perTest: [ ...after.result.perTest, ...after.result.perTest ] }
            };
            const unsupported = { ...after, id: 'unsupported', version: 99 };
            const { afterId, message } = scope.parameters;
            await scope.assert.rejects(async function compare() {
                return await compareRetainedRuns(retainRecords({ before, duplicate, unsupported }), {
                    ...request,
                    afterId
                });
            }, { message });
            return scope.assert.collect();
        }
    })
]);
