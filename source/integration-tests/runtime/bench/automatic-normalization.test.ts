import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type TestScope, suite, test } from '@overkill-dev/test';

import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import {
    benchmark,
    cpuCalibration,
    wallClockMeasurement,
    moduleMeasurement,
    timelineMeasurement,
    workload,
    type MetricBudget
} from '../../../packages/bench/bench.entry-point.ts';
import {
    options,
    measuredMachine,
    firstBenchmark,
    executeMachine,
    executeDirectBenchmarkFixture,
    referenceResource
} from '../../../test-support/normalized-machine.ts';
import {
    type BenchmarkExecutionResult,
    type RunResult,
    type TestCase,
    createRoot,
    createTestPlan
} from '../../../packages/engine/engine.entry-point.ts';

const portableDuration = {
    maximumRatio: 5000,
    relativeTo: cpuCalibration(),
    statistic: { kind: 'observed-maximum' }
} as const;
const plainDuration = { maximum: 5_000_000, statistic: { kind: 'observed-maximum' } } as const;

function createDurationBenchmark(limit: MetricBudget): TestCase {
    return benchmark('automatic duration', {
        kind: 'runtime',
        workloads: [ workload('one', {}) ],
        measurement: wallClockMeasurement(),
        measure({ sample }) {
            const measured = sample.measure(function () {
                return 1;
            });
            return { durationMicroseconds: measured.metrics.durationMicroseconds };
        },
        diagnosticMetrics: [],
        budgets: { one: { durationMicroseconds: limit } }
    }, options);
}
async function moduleImportBenchmark(cleanup: TestScope['cleanup']): Promise<TestCase> {
    const directory = await mkdtemp(join(tmpdir(), 'overkill-normalized-import-'));
    cleanup(async function removeModule() {
        await rm(directory, { recursive: true, force: true });
    });
    const filename = join(directory, 'entry.cjs');
    await writeFile(filename, 'module.exports = () => { throw new Error("Export must not be called."); };');
    return benchmark('automatic cold import', {
        kind: 'startup',
        workloads: [ workload('one', {}) ],
        measurement: timelineMeasurement(moduleMeasurement(), { maximumEvents: 128 }),
        async measure({ sample }) {
            const imported = await sample.importModule({
                url: pathToFileURL(filename),
                cwd: process.cwd(),
                env: null,
                nodeArguments: []
            });
            return { durationMicroseconds: imported.metrics.durationMicroseconds };
        },
        diagnosticMetrics: [],
        budgets: { one: { durationMicroseconds: portableDuration } }
    }, {
        ...options,
        lifecycle: { ...options.lifecycle, warmupSamples: 1 },
        sampling: { ...options.sampling, minimumSamples: 2, maximumSamples: 2 }
    });
}

function benchmarkResult(result: RunResult, title: string): BenchmarkExecutionResult {
    const measured = result
        .perTest
        .find(function (entry) {
            return entry.id.title === title;
        })
        ?.benchmark;
    if (measured === null || measured === undefined) {
        throw new Error(`Missing benchmark evidence for ${title}.`);
    }
    return measured;
}

const assertColdImportReference = defineCompositeAssertion({
    name: 'cold import reference',
    assert(check, result: BenchmarkExecutionResult) {
        return check.group([
            check.equal(result.normalization?.metrics.durationMicroseconds?.source, 'canonical'),
            check.equal(result.metrics.durationMicroseconds?.provenance.collector, 'module-import-v1'),
            check.equal(result.lifecycle?.warmup.samples, 1),
            check.equal(result.timeline?.status, 'omitted')
        ]);
    }
});

const assertOneDirectReference = defineCompositeAssertion({
    name: 'one direct reference',
    assert(check, result: RunResult) {
        const imported = benchmarkResult(result, 'automatic cold import');
        const { normalization } = benchmarkResult(result, 'automatic duration');
        const importNormalization = imported.normalization;
        if (normalization === null || importNormalization === null) {
            return check.group([ check.defined(normalization), check.defined(importNormalization) ]);
        }
        return check.group([
            check.deepEqual(result.runnerErrors, []),
            check.equal(result.status, 'passed'),
            check.equal(result.summary.passed, 2),
            check.equal(normalization.metrics.durationMicroseconds?.source, 'canonical'),
            check.equal(normalization.calibrations[0]?.identity.workload.name, 'integer-mix'),
            check.deepEqual(normalization.calibrations, importNormalization.calibrations)
        ]);
    }
});

export const testNode = suite('automatic benchmark normalization', [
    test(
        'normalizes cold imports and runtime measurements using one direct CPU reference',
        async function (scope) {
            const cold = await moduleImportBenchmark(scope.cleanup);
            const duration = createDurationBenchmark(portableDuration);
            const result = await executeDirectBenchmarkFixture(createTestPlan(createRoot({
                title: 'direct normalization',
                annotations: {},
                controls: {},
                children: [ cold, duration ]
            })));
            scope.assert(assertOneDirectReference, result);
            scope.assert(assertColdImportReference, benchmarkResult(result, 'automatic cold import'));
            return scope.assert.collect();
        }
    ),
    test('does not calibrate when every limit uses the unit of its metric', async function (scope) {
        const root = createRoot({
            title: 'plain limits',
            annotations: {},
            controls: {},
            children: [ createDurationBenchmark(plainDuration) ]
        });
        const result = await executeDirectBenchmarkFixture(createTestPlan(root));
        const measured = firstBenchmark(result);
        scope.assert.equal(result.status, 'passed');
        scope.assert.equal(measured.normalization, null);
        scope.assert.equal(measured.budgets[0]?.relativeTo, null);
        return scope.assert.collect();
    }),
    test('calibrates for baselines while judging plain limits by raw values', async function (scope) {
        const result = await executeMachine(createDurationBenchmark(plainDuration), {
            profileGarbageCollection: 'off',
            garbageCollection: { kind: 'unavailable', reason: 'Not requested.' },
            normalization: {
                mode: 'compare',
                comparesBaselines: true,
                executionId: null,
                profile: 'bench',
                machine: { machineClass: 'fast-mac', metadata: {} },
                references: [],
                saved: []
            }
        });
        const measured = firstBenchmark(result);
        scope.assert.equal(result.status, 'passed');
        scope.assert.equal(measured.normalization?.calibrations.length, 1);
        scope.assert.equal(measured.normalization?.metrics.durationMicroseconds?.budgets.length, 0);
        scope.assert.equal(measured.budgets[0]?.estimate, measured.metrics.durationMicroseconds?.maximum);
        return scope.assert.collect();
    }),
    test('refreshes shared direct calibration for the next execution', async function (scope) {
        let samples = 0;
        const calibration = referenceResource(10, function observe() {
            samples += 1;
        });
        const nodes = [ 'first', 'second' ].map(function (title) {
            return benchmark(title, {
                kind: 'runtime',
                workloads: [ workload('one', {}) ],
                measurement: wallClockMeasurement(),
                measure({ sample }) {
                    return {
                        value: sample
                            .measure(function () {
                                return 6;
                            })
                            .value
                    };
                },
                diagnosticMetrics: [],
                budgets: {
                    one: {
                        value: { maximumRatio: 10, relativeTo: calibration, statistic: { kind: 'observed-maximum' } }
                    }
                }
            }, options);
        });
        const plan = createTestPlan(
            createRoot({ title: 'direct calibration', annotations: {}, controls: {}, children: nodes })
        );
        const first = await executeDirectBenchmarkFixture(plan);
        scope.assert.deepEqual(
            { passed: first.summary.passed, errors: first.runnerErrors, samples },
            { passed: 2, errors: [], samples: 128 }
        );
        const second = await executeDirectBenchmarkFixture(plan);
        scope.assert.deepEqual(
            { passed: second.summary.passed, errors: second.runnerErrors, samples },
            { passed: 2, errors: [], samples: 256 }
        );
        return scope.assert.collect();
    }),
    test(
        'preserves existing GC capabilities when adding an automatic calibration context',
        async function (scope) {
            let collections = 0;
            let references = 0;
            const calibration = referenceResource(10, function observe() {
                references += 1;
            });
            const measured = benchmark(
                'runtime garbage collection',
                {
                    kind: 'runtime',
                    workloads: [ workload('one', {}) ],
                    measurement: wallClockMeasurement(),
                    measure({ sample }) {
                        return {
                            value: sample
                                .measure(function () {
                                    return 60;
                                })
                                .value
                        };
                    },
                    diagnosticMetrics: [],
                    budgets: {
                        one: {
                            value: {
                                maximumRatio: 10,
                                relativeTo: calibration,
                                statistic: { kind: 'observed-maximum' }
                            }
                        }
                    }
                },
                { ...options, lifecycle: { ...options.lifecycle, garbageCollection: 'after-sample' } }
            );
            const result = await executeMachine(measured, {
                normalization: null,
                profileGarbageCollection: 'off',
                garbageCollection: {
                    kind: 'available',
                    collect() {
                        collections += 1;
                    }
                }
            });
            const evidence = firstBenchmark(result);
            scope.assert.deepEqual({
                errors: result.runnerErrors,
                status: result.status,
                collections,
                references,
                normalization: evidence.normalization?.metrics.value?.source,
                rawMedian: evidence.metrics.value?.median,
                normalizedEstimate: evidence.budgets[0]?.estimate
            }, {
                errors: [],
                status: 'passed',
                collections: 128,
                references: 128,
                normalization: 'canonical',
                rawMedian: 60,
                normalizedEstimate: 6
            });
            return scope.assert.collect();
        }
    ),
    test(
        'uses one cached non-CPU calibration for multiple metrics and needs no captured files',
        async function (scope) {
            let samples = 0;
            const result = await measuredMachine(100, 'fast-mac', 1000, function () {
                samples += 1;
            });
            const measured = firstBenchmark(result);
            scope.assert.equal(result.status, 'passed');
            scope.assert.equal(samples, 128);
            scope.assert.equal(measured.normalization?.metrics.value?.source, 'canonical');
            scope.assert.equal(measured.normalization?.calibrations.length, 1);
            scope.assert.equal(measured.budgets[0]?.estimate, 10);
            scope.assert.equal(measured.metrics.value?.median, 1000);
            return scope.assert.collect();
        }
    ),
    test('shares proportional, inverse and raw budgets across different hardware', async function (scope) {
        const fast = await measuredMachine(100, 'fast-mac', 1000, function () {
            return undefined;
        });
        const slow = await measuredMachine(400, 'slow-arm-runner', 4000, function () {
            return undefined;
        });
        const first = firstBenchmark(fast);
        const second = firstBenchmark(slow);
        scope.assert.deepEqual([ fast.status, slow.status ], [ 'passed', 'passed' ]);
        scope.assert.deepEqual(first.budgets, second.budgets);
        scope.assert.equal(second.budgets[0]?.estimate, 10);
        scope.assert.equal(second.normalization?.metrics.value?.budgetReference.machineClass, 'reference-workload');
        scope.assert.equal(second.metrics.value?.median, 4000);
        return scope.assert.collect();
    }),
    test('still detects a real regression on the slower machine', async function (scope) {
        const result = await measuredMachine(400, 'slow-arm-runner', 6000, function () {
            return undefined;
        });
        scope.assert.equal(result.status, 'failed');
        scope.assert.equal(firstBenchmark(result).budgets[0]?.decision, 'fail');
        scope.assert.equal(firstBenchmark(result).budgets[0]?.estimate, 15);
        return scope.assert.collect();
    })
]);
