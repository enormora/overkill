import { suite, test } from '@overkill-dev/test';
import {
    captureReference,
    readReference,
    verifyPerformance,
    verifyTstycheComparison,
    mutationWorkloadId
} from './performance-evidence.ts';

const count = 20;
const inventory = { caseIds: [ 'startup' ], samples: count, fixedCases: new Map<string, number | null>() };
const metric = 'durationMicroseconds';

const startup = {
    verdict: 'pass',
    benchmark: {
        workload: { name: 'startup' },
        status: 'complete',
        samples: count,
        metrics: { [metric]: { count, maximum: 50_000 } },
        budgets: [ { metric, decision: 'pass', precise: true, interval: { lower: 40, upper: 45 }, maximum: 50 } ]
    }
};

function observation(decision: string, upper: number, maximum: number): unknown {
    return {
        status: 'passed',
        errors: [],
        entries: [ {
            ...startup,
            benchmark: {
                ...startup.benchmark,
                budgets: [ { metric, decision, precise: true, interval: { lower: 40, upper }, maximum } ]
            }
        } ]
    };
}

function pairedEvidence(median: number): unknown {
    return {
        status: 'passed',
        errors: [],
        entries: [ {
            ...startup,
            benchmark: {
                ...startup.benchmark,
                metrics: {
                    ...startup.benchmark.metrics,
                    wallMicroseconds: { count, maximum: 100, median },
                    tstycheWallMicroseconds: { count, maximum: 120, median: 100 }
                }
            }
        } ]
    };
}

const completedMetric = 'completedInvocations';
const batchWorkload = 'reused in-process campaign';
type CostBatch = { readonly title: string; readonly verdict: string; readonly benchmark: unknown; };

function costBatch(title: string, samples: number, lower: number): CostBatch {
    return {
        title,
        verdict: 'pass',
        benchmark: {
            workload: { name: batchWorkload },
            status: 'complete',
            samples,
            metrics: { [completedMetric]: { count: samples, maximum: lower } },
            budgets: [ {
                metric: completedMetric,
                decision: 'pass',
                precise: true,
                interval: { lower, upper: lower },
                minimum: 2,
                maximum: null
            } ]
        }
    };
}

export const testNode = suite('performance reference evidence', [
    test('rejects a paired workload with less than a five percent wall-time lead', function (scope) {
        verifyTstycheComparison(pairedEvidence(95), inventory);
        scope.assert.throws(function compare() {
            verifyTstycheComparison(pairedEvidence(96), inventory);
        }, { type: Error, message: /beat TSTyche by 5%/u });
        return scope.assert.collect();
    }),
    test('rounds the calibrated ceiling in the same units as the budget', function (scope) {
        const reference = captureReference(observation('pass', 74_321, 80_000), inventory);
        scope.assert.deepEqual(reference.thresholds, { startup: { [metric]: 75_000 } });
        return scope.assert.collect();
    }),
    test('shares timing and memory thresholds across platforms and Node versions', function (scope) {
        const reference = captureReference(observation('pass', 50, 80), inventory);
        const foreignReference = {
            ...reference,
            host: { platform: 'foreign', architecture: 'foreign', node: 'v0.0.0' },
            thresholds: { startup: { durationMicroseconds: 50, peakResidentBytes: 80 } }
        };
        scope.assert.deepEqual(readReference(foreignReference), foreignReference.thresholds);
        return scope.assert.collect();
    }),
    test('blocks an interval that overlaps the ceiling', function (scope) {
        scope.assert.throws(function compare() {
            verifyPerformance(observation('undecided', 55, 50), inventory);
        }, { type: Error, message: /Budget unproven/u });
        return scope.assert.collect();
    }),
    test('blocks a candidate with missing workloads', function (scope) {
        scope.assert.throws(function compare() {
            verifyPerformance(observation('pass', 45, 50), {
                ...inventory,
                caseIds: [ ...inventory.caseIds, 'import' ]
            });
        }, { type: Error, message: /missing.*import/u });
        return scope.assert.collect();
    }),
    test('verifies same-named workloads in separate mutation batches', function (scope) {
        const first = costBatch('first batch', 2, 2);
        const second = costBatch('second batch', 3, 2);
        const reference = captureReference({
            status: 'passed',
            errors: [],
            entries: [ startup, first, second ]
        }, {
            ...inventory,
            fixedCases: new Map([
                [ mutationWorkloadId(first.title, batchWorkload), 2 ],
                [ mutationWorkloadId(second.title, batchWorkload), 3 ]
            ])
        });
        scope.assert.deepEqual(reference.thresholds, { startup: { [metric]: 45 } });
        return scope.assert.collect();
    }),
    test('rejects a mutation batch below its declared minimum', function (scope) {
        const batch = costBatch('first batch', 2, 1);
        scope.assert.throws(function compare() {
            verifyPerformance(
                { status: 'passed', errors: [], entries: [ startup, batch ] },
                { ...inventory, fixedCases: new Map([ [ mutationWorkloadId(batch.title, batchWorkload), 2 ] ]) }
            );
        }, { message: /Budget unproven/u });
        return scope.assert.collect();
    }),
    test('checks fixed budgets with their own sampling and keeps them out of the reference', function (scope) {
        const evidence = { status: 'passed', errors: [], entries: [ startup ] };
        const fixed = {
            ...startup,
            benchmark: {
                ...startup.benchmark,
                workload: { name: 'eslint' },
                samples: 128,
                metrics: { [metric]: { count: 128, maximum: 50 } }
            }
        };
        const mixed = { ...inventory, fixedCases: new Map([ [ 'eslint', null ] ]) };
        const reference = captureReference({ ...evidence, entries: [ startup, fixed ] }, mixed);
        scope.assert.deepEqual(reference.thresholds, { startup: { [metric]: 45 } });
        scope.assert.throws(function compare() {
            verifyPerformance(evidence, mixed);
        }, { type: Error, message: /missing.*eslint/u });
        return scope.assert.collect();
    })
]);
