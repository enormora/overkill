import path from 'node:path';
import { suite, table, test } from '@overkill-dev/test';
import { completedHistoryRecord } from '../test-support/history-record-fixture.ts';
import { comparisonWork, recordsWithRetry } from '../test-support/run-comparison-fixture.ts';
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
    runtime: null,
    versions: null,
    result: { ...after.result, perTest: [] }
};

export const testNode = suite('retained comparison policy', [
    test('reports final transitions, unfinished work, and recorded conditions', async function (scope) {
        const comparison = await compareRetainedRuns(retainRecords({ before, after }), request);
        const { regression, recovery, unfinished } = comparisonWork;
        scope.assert.equal(comparison.kind, 'compared');
        if (comparison.kind === 'compared') {
            scope.assert.deepEqual(
                [
                    comparison.newlyFailing[0]?.workId,
                    comparison.recovered[0]?.workId,
                    comparison.unfinished[0]?.workId
                ],
                [ regression, recovery, unfinished ]
            );
            scope.assert.deepEqual(
                comparison.conditions.filter(function (condition) {
                    return condition.field === 'seed';
                }),
                [ { field: 'seed', kind: 'changed', before: '42', after: '99' } ]
            );
        }
        const report = reportRunComparison(comparison);
        scope.assert.equal(report.exitCode, 0);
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
    test('reports merged reference conditions and recorded runtime metadata', async function (scope) {
        const runtime = {
            id: { name: 'node', variantId: null, dimensions: {}, scenarios: {} },
            nodeVersion: '26.9.0',
            machineClass: null,
            os: null,
            adapters: []
        };
        const merged = {
            ...after,
            id: 'merged',
            kind: 'merged',
            lineage: [ { id: 'after', path: 'after.json' } ],
            runtime: [ null, runtime ],
            facts: { ...after.facts, execution: { ...after.facts.execution, testFamily: 'benchmark' } }
        };
        const comparison = await compareRetainedRuns(retainRecords({ before, merged }), {
            ...request,
            afterId: 'merged'
        });
        scope.assert.equal(comparison.kind, 'compared');
        if (comparison.kind === 'compared') {
            scope.assert.deepEqual(
                comparison.conditions.filter(function (condition) {
                    return condition.field === 'runtimeMetadata';
                }),
                [ { field: 'runtimeMetadata', kind: 'unknown', before: null, after: [ runtime, null ] } ]
            );
        }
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
            { afterId: 'invalid/id', message: /requires explicit before and after/u },
            { afterId: 'duplicate', message: /duplicate final outcomes/u },
            { afterId: 'unsupported', message: /Unsupported run record schema version/u }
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
