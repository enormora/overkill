import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { suite, test } from '@overkill-dev/test';
import { runWithAttachmentContext } from '../../../attachments/attachment-context.ts';

import {
    createRoot,
    createTestPlan,
    execute,
    type TestCase,
    type RunResult
} from '../../../packages/engine/engine.entry-point.ts';

import type { BenchmarkExecutionResult } from '../../../engine/benchmark-result.ts';
import { benchmarkResultSchema } from '../../../run/benchmark-result-schema.ts';
import { withResource, defineResource } from '../../../packages/test/resources.entry-point.ts';
import {
    benchmark,
    defaultRuntimeCooldownPolicy,
    defaultSamplingPolicy,
    unavailableMetric
} from '../../../packages/bench/bench.entry-point.ts';

async function executeBenchmark(node: TestCase): Promise<RunResult> {
    return await runWithAttachmentContext(null, async function executeWithoutArtifacts() {
        return await execute(
            createTestPlan(createRoot({ annotations: {}, controls: {}, title: 'root', children: [ node ] }))
        );
    });
}

const assertFirstWorkload = defineCompositeAssertion({
    name: 'first workload',
    assert(check, result: RunResult) {
        const first = result.perTest[0];
        if (first?.benchmark === undefined || first.benchmark === null) {
            throw new Error('Missing benchmark summary.');
        }
        return check.group([
            check.equal(first.benchmark.samples, 128),
            check.equal(first.benchmark.metrics.size?.median, 1),
            check.equal(first.attempts[0].benchmark?.status, 'complete')
        ]);
    }
});

const assertBoundedTimeline = defineCompositeAssertion({
    name: 'bounded timeline',
    assert(check, result: RunResult) {
        const measured = result.perTest[0]?.benchmark;
        if (measured === undefined || measured === null) {
            return check.defined(measured);
        }
        const { timeline } = measured;
        if (timeline === null) {
            return check.defined(timeline);
        }
        return check.group([
            check.equal(measured.samples, 2),
            check.equal(timeline.events, 3),
            check.equal(timeline.status, 'omitted'),
            check.true(timeline.omitted > 0)
        ]);
    }
});

const assertCompletedCooldown = defineCompositeAssertion({
    name: 'completed cooldown',
    assert(check, result: RunResult) {
        const cooldown = result.perTest[0]?.benchmark?.lifecycle?.cooldown;
        if (cooldown?.mode !== 'runtime') {
            throw new Error('Expected retained runtime cooldown evidence.');
        }
        return check.group([ check.equal(cooldown.completed, 35), check.equal(cooldown.outcome, 'settled') ]);
    }
});

function measuredBenchmark(result: RunResult): BenchmarkExecutionResult {
    const measured = result.perTest[0]?.benchmark;
    if (measured === undefined || measured === null) {
        throw new Error('Expected benchmark evidence.');
    }
    return measured;
}

const assertNativeCooldown = defineCompositeAssertion({
    name: 'native runtime cooldown',
    assert(check, result: RunResult) {
        const measured = measuredBenchmark(result);
        const cooldown = measured.lifecycle?.cooldown;
        if (cooldown?.mode !== 'runtime') {
            throw new Error('Expected runtime cooldown evidence.');
        }
        return check.group([
            check.equal(result.summary.passed, 1),
            check.partialDeepEqual(cooldown, { completed: 2, windows: 4, outcome: 'settled' }),
            check.true(cooldown.durationMicroseconds >= 200_000),
            check.deepEqual(result.runnerErrors, []),
            check.equal(benchmarkResultSchema.parse(measured).lifecycle?.cooldown.mode, 'runtime')
        ]);
    }
});

const createInvalidCallback = function createInvalid(mode: string): TestCase {
    return benchmark({
        title: mode,
        budgets: { value: { maximum: 2 } },
        run(context) {
            if (mode !== 'missing-region') {
                context.measure(function () {
                    return 1;
                });
            }
            if (mode === 'repeated-region') {
                context.measure(function () {
                    return 2;
                });
            }
            return { value: 1, ...mode === 'undeclared' ? { extra: 2 } : {} };
        }
    });
};

export const testNode = suite('benchmark authoring and sampling', [
    test('bounds lifecycle traces without changing warmup, cleanup, or budgets', async function (scope) {
        let cleanups = 0;
        const result = await executeBenchmark(benchmark({
            title: 'bounded timeline',
            timeline: { maximumEvents: 3 },
            lifecycle: {
                garbageCollection: 'off',
                warmupSamples: 33,
                cooldown: { mode: 'runtime', maximumEventLoopUtilization: 1, timeoutMilliseconds: 60_000 }
            },
            sampling: { ...defaultSamplingPolicy, minimumSamples: 2, maximumSamples: 2 },
            budgets: { value: { minimum: 42, maximum: 42, statistic: { kind: 'observed-maximum' } } },
            run(context) {
                context.cleanup(function reset() {
                    cleanups += 1;
                    context.timeline.mark('reset');
                });
                context.timeline.mark('prepared');
                const measured = context.measure(function operation() {
                    return 42;
                });
                return { value: measured.value };
            }
        }));
        scope.assert.equal(result.summary.passed, 1);
        scope.assert(assertBoundedTimeline, result);
        scope.assert.equal(cleanups, 35);
        scope.assert(assertCompletedCooldown, result);
        return scope.assert.collect();
    }),
    test('runs native cooldown after cleanup without leaking resources', async function (scope) {
        const result = await executeBenchmark(benchmark({
            title: 'runtime settling',
            lifecycle: {
                garbageCollection: 'profile-default',
                warmupSamples: 0,
                cooldown: { ...defaultRuntimeCooldownPolicy, maximumEventLoopUtilization: 1 }
            },
            sampling: { ...defaultSamplingPolicy, minimumSamples: 2, maximumSamples: 2 },
            budgets: { value: { maximum: 2, statistic: { kind: 'observed-maximum' } } },
            run(context) {
                context.cleanup(async function () {
                    await Promise.resolve();
                });
                const measured = context.measure(function operation() {
                    return 1;
                });
                return { value: measured.value };
            }
        }));
        scope.assert(assertNativeCooldown, result);
        return scope.assert.collect();
    }),
    test('samples asynchronous operations with explicit diagnostic metrics', async function (scope) {
        const result = await executeBenchmark(benchmark({
            title: 'async',
            sampling: { ...defaultSamplingPolicy, minimumSamples: 2, maximumSamples: 2 },
            budgets: { value: { maximum: 4, statistic: { kind: 'observed-maximum' } } },
            diagnosticMetrics: [ 'diagnostic' ],
            async run(context) {
                const measured = await context.measure(async function () {
                    return 3;
                });
                return { value: measured.value, diagnostic: 0 };
            }
        }));
        scope.assert.equal(result.summary.passed, 1);
        scope.assert.equal(result.perTest[0]?.benchmark?.samples, 2);
        scope.assert.equal(result.perTest[0]?.benchmark?.metrics.diagnostic?.median, 0);
        return scope.assert.collect();
    }),
    test('expands workloads and stops at the first precise checkpoint', async function (scope) {
        let calls = 0;
        const result = await executeBenchmark(benchmark({
            title: 'workloads',
            workloads: [
                { name: 'small', parameters: { size: 1 }, budgets: { size: { maximum: 2 } } },
                { name: 'large', parameters: { size: 2 }, budgets: { size: { maximum: 3 } } }
            ],
            run(context) {
                calls += 1;
                const measured = context.measure(function () {
                    return context.workload.parameters.size;
                });
                return { size: measured.value };
            }
        }));
        scope.assert.equal(calls, 320);
        scope.assert.equal(result.summary.passed, 2);
        scope.assert.deepEqual(
            result.perTest.map(function (entry) {
                return entry.workId.workload?.name;
            }),
            [ 'small', 'large' ]
        );
        scope.assert(assertFirstWorkload, result);
        return scope.assert.collect();
    }),
    test('acquires one resource envelope around repeated samples', async function (scope) {
        let acquired = 0;
        let disposed = 0;
        const resource = defineResource({
            name: 'fixture',
            scope: 'per-case',
            requirements: [],
            acquire() {
                acquired += 1;
                return { bytes: 3 };
            },
            dispose() {
                disposed += 1;
            }
        });
        const result = await executeBenchmark(benchmark({
            title: 'resource',
            run: withResource(resource, function (context) {
                const measured = context.measure(function () {
                    return context.resources.fixture.bytes;
                });
                return { bytes: measured.value };
            }),
            budgets: { bytes: { maximum: 4 } }
        }));
        scope.assert.equal(result.summary.passed, 1);
        scope.assert.equal(acquired, 1);
        scope.assert.equal(disposed, 1);
        return scope.assert.collect();
    }),
    test('reports unavailable metrics as budget failures', async function (scope) {
        const result = await executeBenchmark(benchmark({
            title: 'unavailable',
            budgets: { unsupported: { maximum: 1 } },
            run(context) {
                context.measure(function () {
                    return 1;
                });
                return {
                    unsupported: unavailableMetric('Unsupported host.', {
                        collector: 'host',
                        scope: 'process',
                        unit: 'count'
                    })
                };
            }
        }));
        scope.assert.equal(result.summary.failed, 1);
        scope.assert.equal(result.perTest[0]?.benchmark?.budgets[0]?.decision, 'unavailable');
        scope.assert.equal(result.runnerErrors.length, 0);
        return scope.assert.collect();
    }),
    test('keeps unresolved intervals inconclusive with a measurement error', async function (scope) {
        let value = 0;
        const result = await executeBenchmark(
            benchmark({
                title: 'overlap',
                sampling: { ...defaultSamplingPolicy, maximumSamples: 128 },
                budgets: { value: { maximum: 0.5 } },
                run(context) {
                    context.measure(function () {
                        return 1;
                    });
                    value += 1;
                    return { value: value % 2 };
                }
            })
        );
        scope.assert.equal(result.status, 'failed');
        scope.assert.equal(result.summary.inconclusive, 1);
        scope.assert.equal(result.runnerErrors[0]?.subtype, 'measurement');
        scope.assert.equal(result.perTest[0]?.benchmark?.status, 'incomplete');
        return scope.assert.collect();
    }),
    test('rejects an undeclared metric and missing or repeated regions', async function (scope) {
        const createInvalid = createInvalidCallback;
        for (const mode of [ 'undeclared', 'missing-region', 'repeated-region' ]) {
            const result = await executeBenchmark(createInvalid(mode));
            scope.assert.equal(result.summary.inconclusive, 1);
            scope.assert.equal(result.runnerErrors[0]?.subtype, 'measurement');
        }

        return scope.assert.collect();
    })
]);
