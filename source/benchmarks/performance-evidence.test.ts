import { suite, test } from '@overkill-dev/test';
import { captureReference, readReference, verifyPerformance } from './performance-evidence.ts';

const count = 20;
const inventory = { caseIds: [ 'startup' ], samples: count, fixedCases: [] };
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

function observation(decision: string, precise: boolean, upper: number, maximum: number): unknown {
    return {
        status: 'passed',
        errors: [],
        entries: [ {
            ...startup,
            benchmark: {
                ...startup.benchmark,
                budgets: [ { metric, decision, precise, interval: { lower: 40, upper }, maximum } ]
            }
        } ]
    };
}

export const testNode = suite('performance reference evidence', [
    test('rounds the calibrated ceiling in the same units as the budget', function (scope) {
        const reference = captureReference(observation('pass', true, 74_321, 80_000), inventory);
        scope.assert.deepEqual(reference.thresholds, { startup: { [metric]: 75_000 } });
        return scope.assert.collect();
    }),
    test('shares timing and memory thresholds across platforms and Node versions', function (scope) {
        const reference = captureReference(observation('pass', true, 50, 80), inventory);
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
            verifyPerformance(observation('undecided', true, 55, 50), inventory);
        }, { type: Error, message: /Budget unproven/ });
        return scope.assert.collect();
    }),
    test('blocks a candidate with missing workloads', function (scope) {
        scope.assert.throws(function compare() {
            verifyPerformance(observation('pass', true, 45, 50), {
                ...inventory,
                caseIds: [ ...inventory.caseIds, 'import' ]
            });
        }, { type: Error, message: /missing.*import/ });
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
        const mixed = { ...inventory, fixedCases: [ 'eslint' ] };
        const reference = captureReference({ ...evidence, entries: [ startup, fixed ] }, mixed);
        scope.assert.deepEqual(reference.thresholds, { startup: { [metric]: 45 } });
        scope.assert.throws(function compare() {
            verifyPerformance(evidence, mixed);
        }, { type: Error, message: /missing.*eslint/ });
        return scope.assert.collect();
    })
]);
