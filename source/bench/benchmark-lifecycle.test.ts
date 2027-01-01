import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { type TestScope, suite, test } from '@overkill-dev/test';

import { benchmarkLifecyclePolicySchema } from '../run/benchmark-policy-schema.ts';
import { runBenchmark } from '../test-support/run-benchmark.ts';
import type { TestCase } from '../packages/engine/engine.entry-point.ts';

import type { BenchmarkExecutionResult, BenchmarkLifecycleResult } from '../engine/benchmark-result.ts';
import { CaseRunnerError, type RunResult, type TestOutcome } from '../engine/run-result.ts';
import { benchmarkResultSchema } from '../run/benchmark-result-schema.ts';
import {
    benchmark,
    type BenchmarkContext,
    type BenchmarkLifecyclePolicy,
    type SynchronousMeasure,
    defaultBenchmarkLifecyclePolicy,
    defaultSamplingPolicy
} from '../packages/bench/bench.entry-point.ts';

const shortSampling = { ...defaultSamplingPolicy, minimumSamples: 2, maximumSamples: 2 };
const measuredOnly: BenchmarkLifecyclePolicy = {
    garbageCollection: 'profile-default',
    warmupSamples: 0,
    cooldown: { mode: 'off' }
};

function measurementResult(
    result: RunResult
): BenchmarkExecutionResult & { readonly lifecycle: BenchmarkLifecycleResult; } {
    const measured = result.perTest[0]?.benchmark;
    if (measured?.lifecycle === undefined || measured.lifecycle === null) {
        throw new Error('Expected benchmark lifecycle evidence.');
    }
    return { ...measured, lifecycle: measured.lifecycle };
}

type SingleValue = { readonly value: number; };

function valueBenchmark(
    title: string,
    lifecycle: BenchmarkLifecyclePolicy,
    run: (context: BenchmarkContext<SynchronousMeasure>) => SingleValue
): TestCase {
    return benchmark({
        title,
        lifecycle,
        sampling: shortSampling,
        run,
        budgets: { value: { maximum: 2, statistic: { kind: 'observed-maximum' } } }
    });
}

function failureOutcome(result: RunResult): Extract<TestOutcome, { readonly kind: 'fail'; }> {
    const outcome = result.perTest[0]?.outcome;
    if (outcome?.kind !== 'fail') {
        throw new Error('Expected benchmark cleanup failure.');
    }
    return outcome;
}

const assertAutomaticWarmup = defineCompositeAssertion({
    name: 'automatic warmup',
    assert(check, result: RunResult) {
        const measured = measurementResult(result);
        const initialChecks = check.group([
            check.partialDeepEqual(measured, {
                samples: 2,
                metrics: { value: { maximum: 1 } },
                lifecycle: { warmup: { samples: 32, metrics: { value: { maximum: 1000 } } } }
            }),
            check.deepEqual(measured.lifecycle.policy, { ...defaultBenchmarkLifecyclePolicy, garbageCollection: 'off' })
        ]);
        const attempt = result.perTest[0]?.attempts[0].benchmark;
        if (attempt === undefined || attempt === null) {
            return check.group([ initialChecks, check.defined(attempt) ]);
        }
        return check.group([ initialChecks, check.defined(attempt), check.deepEqual(attempt, measured) ]);
    }
});

export const testNode = suite('benchmark invocation lifetimes', [
    test(
        'rejects invalid cleanup callbacks while releasing already registered resources',
        async function (scope) {
            let cleanups = 0;
            const result = await runBenchmark(valueBenchmark('invalid cleanup', measuredOnly, function (context) {
                context.cleanup(function releaseResource() {
                    cleanups += 1;
                });
                const measured = context.measure(function () {
                    return 1;
                });
                Reflect.apply(context.cleanup, undefined, [ null ]);
                return { value: measured.value };
            }));
            scope.assert.equal(result.summary.failed, 1);
            scope.assert.equal(cleanups, 1);
            scope.assert.partialDeepEqual(failureOutcome(result), {
                failures: [ { kind: 'body-error', error: { message: 'context.cleanup() requires a callback.' } } ]
            });
            scope.assert.deepEqual(measurementResult(result).lifecycle.cleanup, { callbacks: 1, failures: 0 });
            return scope.assert.collect();
        }
    ),
    test('preserves established budget failures through a measurement interruption', async function (scope) {
        let calls = 0;
        const result = await runBenchmark(
            benchmark({
                title: 'interrupted budgets',
                lifecycle: measuredOnly,
                sampling: { ...defaultSamplingPolicy, maximumSamples: 256 },
                run(context) {
                    context.measure(function () {
                        return 1;
                    });
                    calls += 1;
                    if (calls === 129) {
                        throw new CaseRunnerError('Runtime observation unavailable.', {
                            subtype: 'measurement',
                            cause: null
                        });
                    }
                    return { failed: 2, unresolved: calls % 2 };
                },
                budgets: { failed: { maximum: 1 }, unresolved: { maximum: 0.5 } }
            })
        );
        scope.assert.equal(result.summary.failed, 1);
        scope.assert.equal(measurementResult(result).samples, 128);
        scope.assert.partialDeepEqual(failureOutcome(result), { failures: [ { kind: 'assertion' } ] });
        scope.assert.equal(result.runnerErrors[0]?.subtype, 'measurement');
        return scope.assert.collect();
    }),
    test('validates lifecycle policy at authoring without invoking the workload', function (scope) {
        let calls = 0;
        function countCall(): SingleValue {
            calls += 1;
            return { value: 1 };
        }
        for (const warmupSamples of [ -1, 0.5, 65_537 ]) {
            scope.assert.throws(function () {
                valueBenchmark('invalid lifecycle', { ...measuredOnly, warmupSamples }, countCall);
            }, { name: 'ZodError' });
            scope.assert.false(
                benchmarkLifecyclePolicySchema.safeParse({ warmupSamples, cooldown: { mode: 'off' } }).success
            );
        }
        scope.assert.equal(calls, 0);
        return scope.assert.collect();
    }),
    test(
        'warms automatically and excludes warmup values from budgets and measured counts',
        async function (scope) {
            let calls = 0;
            const node = valueBenchmark('automatic', defaultBenchmarkLifecyclePolicy, function (context) {
                calls += 1;
                return {
                    value: context
                        .measure(function () {
                            return calls <= 32 ? 1000 : 1;
                        })
                        .value
                };
            });
            const result = await runBenchmark(node);
            scope.assert.equal(result.summary.passed, 1);
            scope.assert.equal(calls, 34);
            scope.assert(assertAutomaticWarmup, result);
            return scope.assert.collect();
        }
    ),
    test('supports cold-start opt-out and preserves synchronous measured values', async function (scope) {
        let calls = 0;
        const result = await runBenchmark(valueBenchmark('cold', measuredOnly, function (context) {
            const measured = context.measure(function () {
                calls += 1;
                return calls;
            });
            return { value: measured.value };
        }));
        scope.assert.equal(result.summary.passed, 1);
        scope.assert.equal(calls, 2);
        scope.assert.equal(result.perTest[0]?.benchmark?.lifecycle?.warmup.samples, 0);
        return scope.assert.collect();
    }),
    test(
        'cleans every invocation in reverse order before the next preparation',
        async function (scope) {
            const events: string[] = [];
            let calls = 0;
            const result = await runBenchmark(
                valueBenchmark('order', {
                    garbageCollection: 'profile-default',
                    warmupSamples: 1,
                    cooldown: { mode: 'off' }
                }, function (context) {
                    calls += 1;
                    const index = calls;
                    events.push(`prepare:${index}`);
                    context.cleanup(function () {
                        events.push(`first:${index}`);
                    });
                    context.cleanup(async function () {
                        await Promise.resolve();
                        events.push(`second:${index}`);
                    });
                    return {
                        value: context
                            .measure(function () {
                                events.push(`measure:${index}`);
                                return 1;
                            })
                            .value
                    };
                })
            );
            scope.assert.equal(result.summary.passed, 1);
            scope.assert.deepEqual(events, [
                'prepare:1',
                'measure:1',
                'second:1',
                'first:1',
                'prepare:2',
                'measure:2',
                'second:2',
                'first:2',
                'prepare:3',
                'measure:3',
                'second:3',
                'first:3'
            ]);
            scope.assert.deepEqual(measurementResult(result).lifecycle.cleanup, { callbacks: 6, failures: 0 });
            return scope.assert.collect();
        }
    ),
    test(
        'retains completed readings and all cleanup failures while stopping further sampling',
        async function (scope) {
            let calls = 0;
            const result = await runBenchmark(valueBenchmark('failed cleanup', measuredOnly, function (context) {
                calls += 1;
                context.cleanup(function () {
                    throw new Error('first cleanup');
                });
                context.cleanup(function () {
                    throw new Error('second cleanup');
                });
                return {
                    value: context
                        .measure(function () {
                            return 1;
                        })
                        .value
                };
            }));
            const measured = measurementResult(result);
            scope.assert.equal(calls, 1);
            scope.assert.equal(result.summary.failed, 1);
            scope.assert.partialDeepEqual(measured, {
                samples: 1,
                status: 'incomplete',
                metrics: { value: { count: 1 } },
                lifecycle: { cleanup: { callbacks: 2, failures: 2 } }
            });
            scope.assert.partialDeepEqual(failureOutcome(result), {
                kind: 'fail',
                failures: [
                    { kind: 'cleanup-error', error: { message: 'second cleanup' } },
                    { kind: 'cleanup-error', error: { message: 'first cleanup' } }
                ]
            });
            return scope.assert.collect();
        }
    ),
    test('cleans failed warmup preparation and preserves body and cleanup errors', async function (scope) {
        const result = await runBenchmark(
            valueBenchmark('failed preparation', defaultBenchmarkLifecyclePolicy, function (context) {
                context.cleanup(function () {
                    throw new Error('cleanup failed');
                });
                throw new Error('preparation failed');
            })
        );
        const measured = measurementResult(result);
        scope.assert.equal(measured.samples, 0);
        scope.assert.equal(measured.lifecycle.warmup.samples, 0);
        scope.assert.partialDeepEqual(failureOutcome(result), {
            kind: 'fail',
            failures: [
                { kind: 'body-error', error: { message: 'preparation failed' } },
                { kind: 'cleanup-error', error: { message: 'cleanup failed' } }
            ]
        });
        return scope.assert.collect();
    }),
    test('rejects late cleanup registration and still executes remaining callbacks', async function (scope) {
        let completed = false;
        const result = await runBenchmark(valueBenchmark('late registration', measuredOnly, function (context) {
            context.cleanup(function () {
                completed = true;
            });
            context.cleanup(function () {
                context.cleanup(function () {
                    return undefined;
                });
            });
            return {
                value: context
                    .measure(function () {
                        return 1;
                    })
                    .value
            };
        }));
        scope.assert.true(completed);
        scope.assert.equal(result.summary.failed, 1);
        scope.assert.deepEqual(measurementResult(result).lifecycle.cleanup, { callbacks: 2, failures: 1 });
        return scope.assert.collect();
    }),
    test(
        'decodes historical benchmark evidence without inventing lifecycle observations',
        async function (scope: TestScope) {
            const result = await runBenchmark(valueBenchmark('historical', measuredOnly, function (context) {
                return {
                    value: context
                        .measure(function () {
                            return 1;
                        })
                        .value
                };
            }));
            const measured = measurementResult(result);
            scope.require.defined(measured);
            const { lifecycle: _lifecycle, ...historical } = measured;
            scope.assert.equal(benchmarkResultSchema.parse(historical).lifecycle, null);
            return scope.assert.collect();
        }
    )
]);
