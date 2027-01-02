import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { type TestScope, suite, test } from '@overkill-dev/test';

import { canonicalJson } from '../canonical-identity.ts';
import { runBenchmark } from '../test-support/run-benchmark.ts';

import { benchmarkResultSchema } from '../run/benchmark-result-schema.ts';
import {
    benchmark,
    type MeasurementEvidence,
    type MeasurementTarget,
    threadCpuCollector,
    defaultSamplingPolicy
} from '../packages/bench/bench.entry-point.ts';
import { createMeasurementSample } from './measurement-region.ts';
import { defaultMeasurementTarget, withMeasurementTarget } from './measurement-target.ts';

import { currentMeasurementContext } from './measurement-context.ts';
import { wallClockMeasurement, measurementStrategy } from './measurement-strategy.ts';

const sampling = { ...defaultSamplingPolicy, minimumSamples: 2, maximumSamples: 2 };
function targetWithClock(now: () => number): MeasurementTarget {
    const target = defaultMeasurementTarget();
    return {
        ...target,
        identity: { ...target.identity, name: 'target', semantics: { instrumentation: 'local-v1' } },
        normalization: 'raw',
        nowMicroseconds: now
    };
}
const assertInvocationOrder = defineCompositeAssertion({
    name: 'invocation order',
    assert(check, evidence: MeasurementEvidence) {
        return check.group([
            check.deepEqual(
                evidence.invocations.map(function identity(entry) {
                    return [ entry.invocation.phase, entry.invocation.index, entry.invocation.attempt.index ];
                }),
                [ [ 'warmup', 0, 0 ], [ 'measured', 0, 0 ], [ 'measured', 1, 0 ] ]
            ),
            check.true(evidence.invocations.every(function sameTarget(entry) {
                return entry.target.name === 'target' && entry.status === 'complete';
            }))
        ]);
    }
});
export const testNode = suite('measurement targets and attribution', [
    test('allocates distinct measurement IDs under microtest policy', function (scope) {
        const executionIds = new Set<string>();
        for (let invocation = 0; invocation < 129; invocation += 1) {
            executionIds.add(currentMeasurementContext().invocation.execution);
        }
        scope.assert.equal(executionIds.size, 129);
        return scope.assert.collect();
    }),
    test('rejects reversed and nonfinite target clock intervals', function (scope) {
        for (const stopped of [ 9, Number.NaN ]) {
            let readings = 0;
            const target = targetWithClock(function readTargetClock() {
                readings += 1;
                return readings === 1 ? 10 : stopped;
            });
            const strategy = withMeasurementTarget(target, wallClockMeasurement());
            scope.assert.throws(function () {
                createMeasurementSample(strategy, scope.signal).sample.measure(function () {
                    return 1;
                });
            }, { message: 'Measurement clock must produce a finite nonnegative interval.' });
        }
        return scope.assert.collect();
    }),
    test('requires explicit target names and clock domains', function (scope) {
        const target = defaultMeasurementTarget();
        for (const identity of [ { ...target.identity, name: '' }, { ...target.identity, clock: '' } ]) {
            scope.assert.throws(function () {
                withMeasurementTarget({ ...target, identity }, wallClockMeasurement());
            }, { message: 'Measurement targets require a name and clock domain.' });
        }
        return scope.assert.collect();
    }),
    test('rejects host CPU metrics for another runtime or target instance', function (scope) {
        const target = defaultMeasurementTarget();
        for (const identity of [ { ...target.identity, scope: 'remote' }, { ...target.identity, instance: 'other' } ]) {
            let operations = 0;
            const strategy = withMeasurementTarget(
                { ...target, identity },
                measurementStrategy([ threadCpuCollector() ])
            );
            scope.assert.throws(function () {
                createMeasurementSample(strategy, scope.signal).sample.measure(function () {
                    operations += 1;
                });
            }, { message: 'Node collectors require the executing runtime as their measured target.' });
            scope.assert.equal(operations, 0);
        }
        return scope.assert.collect();
    }),
    test('uses the selected clock without adding a promise to synchronous work', function (scope) {
        let clock = 0;
        const target = targetWithClock(function readTargetClock() {
            clock += 25;
            return clock;
        });
        const measured = createMeasurementSample(withMeasurementTarget(target, wallClockMeasurement()), scope.signal)
            .sample
            .measure(function () {
                return 7;
            });
        scope.assert.false(measured instanceof Promise);
        scope.assert.equal(measured.value, 7);
        scope.assert.partialDeepEqual(measured.metrics.durationMicroseconds, { availability: 'available', value: 25 });
        return scope.assert.collect();
    }),
    test('applies GC and cooldown to the target after cleanup for every invocation', async function (scope: TestScope) {
        const events: string[] = [];
        const target: MeasurementTarget = {
            ...targetWithClock(function readTargetClock() {
                return performance.now() * 1000;
            }),
            garbageCollection: {
                kind: 'available',
                run() {
                    events.push('gc');
                }
            },
            cooldown: {
                kind: 'available',
                async run(_policy, _signal, previous) {
                    events.push('cooldown');
                    return {
                        evidence: { ...previous, completed: previous.completed + 1, outcome: 'settled' },
                        error: null
                    };
                }
            }
        };
        const result = await runBenchmark(benchmark({
            title: 'target lifecycle',
            target,
            sampling,
            lifecycle: {
                warmupSamples: 1,
                garbageCollection: 'after-sample',
                cooldown: { mode: 'runtime', maximumEventLoopUtilization: 1, timeoutMilliseconds: 1000 }
            },
            run(context) {
                context.cleanup(function cleanupSample() {
                    events.push('cleanup');
                });
                const measured = context.measure(function () {
                    events.push('operation');
                    return 1;
                });
                return { value: measured.value };
            },
            budgets: { value: { minimum: 1, maximum: 1, statistic: { kind: 'observed-maximum' } } }
        }));
        scope.assert.equal(result.summary.passed, 1);
        scope.assert.deepEqual(
            events,
            Array
                .from({ length: 3 }, function invocationEvents() {
                    return [ 'operation', 'cleanup', 'gc', 'cooldown' ];
                })
                .flat()
        );
        const evidence = result.perTest[0]?.benchmark?.lifecycle?.measurement;
        scope.require.defined(evidence);
        scope.assert(assertInvocationOrder, evidence);
        return scope.assert.collect();
    }),
    test('rejects unavailable target capabilities before warmup', async function (scope) {
        let operations = 0;
        const target: MeasurementTarget = {
            ...targetWithClock(function readTargetClock() {
                return 0;
            }),
            cooldown: { kind: 'unavailable', reason: 'No target settling' }
        };
        const unsupported = benchmark({
            title: 'unsupported settling',
            target,
            sampling,
            lifecycle: {
                warmupSamples: 1,
                garbageCollection: 'off',
                cooldown: { mode: 'runtime', maximumEventLoopUtilization: 1, timeoutMilliseconds: 1000 }
            },
            run(context) {
                return {
                    value: context
                        .measure(function () {
                            operations += 1;
                            return 1;
                        })
                        .value
                };
            },
            budgets: { value: { maximum: 2, statistic: { kind: 'observed-maximum' } } }
        });
        const result = await runBenchmark(unsupported);
        scope.assert.equal(operations, 0);
        scope.assert.equal(result.summary.passed, 0);
        scope.assert.partialDeepEqual(result.runnerErrors, [ {
            message: 'No target settling',
            subtype: 'measurement'
        } ]);
        scope.assert.equal(result.perTest[0]?.benchmark?.status, 'incomplete');
        return scope.assert.collect();
    }),
    test(
        'rejects independently versioned lifecycle evidence',
        async function (scope: TestScope) {
            const historical = benchmark({
                title: 'historical',
                sampling,
                lifecycle: { warmupSamples: 0, garbageCollection: 'off', cooldown: { mode: 'off' } },
                run(context) {
                    return {
                        value: context
                            .measure(function () {
                                return 1;
                            })
                            .value
                    };
                },
                budgets: { value: { maximum: 2, statistic: { kind: 'observed-maximum' } } }
            });
            const result = await runBenchmark(historical);
            const measured = result.perTest[0]?.benchmark;
            scope.require.defined(measured);
            scope.require.defined(measured.lifecycle);
            const { measurement: _measurement, ...lifecycle } = measured.lifecycle;
            scope.assert.throws(function historicalLifecycle() {
                benchmarkResultSchema.parse({ ...measured, lifecycle: { ...lifecycle, version: 2 } });
            }, { name: 'ZodError' });
            scope.assert.equal(canonicalJson(benchmarkResultSchema.parse(measured)), canonicalJson(measured));
            return scope.assert.collect();
        }
    )
]);
