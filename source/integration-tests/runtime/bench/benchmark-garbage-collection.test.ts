import { setTimeout as delay } from 'node:timers/promises';
import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { type TestScope, suite, test, table } from '@overkill-dev/test';

import { createRoot, createTestPlan, execute } from '../../../packages/engine/engine.entry-point.ts';
import {
    measureConstantValue,
    executeGarbageCollectionBenchmark,
    garbageCollectionBenchmark,
    shortLifecycle
} from '../../../test-support/benchmark-garbage-collection-fixture.ts';
import type { BenchmarkExecutionResult } from '../../../engine/benchmark-result.ts';
import type { RunResult } from '../../../engine/run-result.ts';
import { benchmarkResultSchema } from '../../../run/benchmark-result-schema.ts';

function measuredBenchmark(result: RunResult): BenchmarkExecutionResult {
    const measured = result.perTest[0]?.benchmark;
    if (measured === null || measured === undefined) {
        throw new Error('Missing benchmark evidence.');
    }
    return measured;
}

const assertCombinedFailures = defineCompositeAssertion({
    name: 'combined failures',
    assert(check, result: RunResult) {
        const initialChecks = check.equal(result.summary.failed, 1);
        const outcome = result.perTest[0]?.outcome;
        if (outcome?.kind !== 'fail') {
            throw new Error('Expected a failed benchmark.');
        }
        const intermediateChecks = check.group([
            check.partialDeepEqual(outcome, {
                kind: 'fail',
                failures: [
                    { kind: 'body-error', error: { message: 'body failed' } },
                    { kind: 'cleanup-error', error: { message: 'cleanup failed' } }
                ]
            }),
            check.partialDeepEqual(result.runnerErrors, [ {
                subtype: 'measurement',
                message: 'Benchmark garbage collection failed: gc failed'
            } ])
        ]);
        if (measuredBenchmark(result).lifecycle === null) {
            return check.group([
                initialChecks,
                intermediateChecks,
                check.defined(measuredBenchmark(result).lifecycle)
            ]);
        }
        return check.group([
            initialChecks,
            intermediateChecks,
            check.defined(measuredBenchmark(result).lifecycle),
            check.partialDeepEqual(measuredBenchmark(result).lifecycle ?? {}, {
                garbageCollection: { mode: 'after-sample', completed: 0, failures: 1 }
            })
        ]);
    }
});

export const testNode = suite('explicit benchmark garbage collection', [
    test(
        'collects after every warmup and measured cleanup outside the measured region',
        async function (scope) {
            const events: string[] = [];
            const node = garbageCollectionBenchmark(
                function (context) {
                    events.push('prepare');
                    context.cleanup(function () {
                        events.push('first cleanup');
                    });
                    context.cleanup(function () {
                        events.push('second cleanup');
                    });
                    return {
                        value: context
                            .measure(function () {
                                events.push('measure');
                                return 1;
                            })
                            .value
                    };
                },
                shortLifecycle,
                10_000
            );
            const result = await executeGarbageCollectionBenchmark(node, {
                normalization: null,
                profileGarbageCollection: 'off',
                garbageCollection: {
                    kind: 'available',
                    collect() {
                        events.push('gc');
                    }
                }
            });
            scope.assert.equal(result.summary.passed, 1);
            scope.assert.deepEqual(
                events,
                Array
                    .from({ length: 3 }, function () {
                        return [
                            'prepare',
                            'measure',
                            'second cleanup',
                            'first cleanup',
                            'gc'
                        ];
                    })
                    .flat()
            );
            scope.assert.partialDeepEqual(measuredBenchmark(result), {
                samples: 2,
                lifecycle: { garbageCollection: { mode: 'after-sample', completed: 3, failures: 0 } }
            });
            return scope.assert.collect();
        }
    ),
    table({
        title: 'garbage collection policy precedence',
        cases: ([ 'off', 'after-sample' ] as const).flatMap(function profileCases(profile) {
            return ([ 'off', 'after-sample', 'profile-default' ] as const).map(function requestedPolicy(request) {
                return { profile, request };
            });
        }),
        caseTitle(parameters) {
            return `${parameters.profile} profile with ${parameters.request} benchmark policy`;
        },
        async test(scope) {
            const { profile, request } = scope.parameters;
            let collections = 0;
            const effective = request === 'profile-default' ? profile : request;
            const result = await executeGarbageCollectionBenchmark(
                garbageCollectionBenchmark(measureConstantValue, {
                    ...shortLifecycle,
                    warmupSamples: 0,
                    garbageCollection: request
                }, 10_000),
                {
                    normalization: null,
                    profileGarbageCollection: profile,
                    garbageCollection: {
                        kind: 'available',
                        collect() {
                            collections += 1;
                        }
                    }
                }
            );
            scope.assert.equal(result.summary.passed, 1);
            scope.assert.equal(collections, effective === 'off' ? 0 : 2);
            scope.assert.equal(measuredBenchmark(result).lifecycle?.policy.garbageCollection, effective);
            return scope.assert.collect();
        }
    }),
    test('rejects requested GC before invoking a direct engine benchmark', async function (scope) {
        let calls = 0;
        const node = garbageCollectionBenchmark(
            function (context) {
                calls += 1;
                return {
                    value: context
                        .measure(function () {
                            return 1;
                        })
                        .value
                };
            },
            shortLifecycle,
            10_000
        );
        const result = await execute(createTestPlan(createRoot({
            title: 'root',
            children: [ node ],
            annotations: {},
            controls: {}
        })));
        scope.assert.equal(calls, 0);
        scope.assert.equal(result.runnerErrors[0]?.subtype, 'measurement');
        scope.assert.equal(result.perTest[0]?.benchmark?.status, 'incomplete');
        return scope.assert.collect();
    }),
    test(
        'preserves body, cleanup and GC failures while stopping further invocations',
        async function (scope) {
            const events: string[] = [];
            const result = await executeGarbageCollectionBenchmark(
                garbageCollectionBenchmark(
                    function (context) {
                        context.cleanup(function () {
                            events.push('cleanup');
                            throw new Error('cleanup failed');
                        });
                        context.cleanup(function () {
                            events.push('remaining cleanup');
                        });
                        context.measure(function () {
                            return 1;
                        });
                        throw new Error('body failed');
                    },
                    shortLifecycle,
                    10_000
                ),
                {
                    normalization: null,
                    profileGarbageCollection: 'off',
                    garbageCollection: {
                        kind: 'available',
                        collect() {
                            events.push('gc');
                            throw new Error('gc failed');
                        }
                    }
                }
            );
            scope.assert.deepEqual(events, [ 'remaining cleanup', 'cleanup', 'gc' ]);
            scope.assert(assertCombinedFailures, result);
            return scope.assert.collect();
        }
    ),
    test('retains validated readings when collection fails', async function (scope) {
        const result = await executeGarbageCollectionBenchmark(
            garbageCollectionBenchmark(
                function (context) {
                    return {
                        value: context
                            .measure(function () {
                                return 1;
                            })
                            .value
                    };
                },
                { ...shortLifecycle, warmupSamples: 0 },
                10_000
            ),
            {
                normalization: null,
                profileGarbageCollection: 'off',
                garbageCollection: {
                    kind: 'available',
                    collect() {
                        throw new Error('gc failed');
                    }
                }
            }
        );
        scope.assert.partialDeepEqual(measuredBenchmark(result), {
            samples: 1,
            status: 'incomplete',
            metrics: { value: { count: 1 } }
        });
        scope.assert.equal(result.runnerErrors[0]?.subtype, 'measurement');
        return scope.assert.collect();
    }),
    test('skips GC after cancellation during cleanup', async function (scope) {
        let collections = 0;
        const result = await executeGarbageCollectionBenchmark(
            garbageCollectionBenchmark(
                function (context) {
                    context.cleanup(async function () {
                        await delay(1000, undefined, { signal: context.signal });
                    });
                    return {
                        value: context
                            .measure(function () {
                                return 1;
                            })
                            .value
                    };
                },
                { ...shortLifecycle, warmupSamples: 0 },
                100
            ),
            {
                normalization: null,
                profileGarbageCollection: 'off',
                garbageCollection: {
                    kind: 'available',
                    collect() {
                        collections += 1;
                    }
                }
            }
        );
        scope.assert.equal(collections, 0);
        scope.assert.equal(result.summary.failed, 1);
        return scope.assert.collect();
    }),
    test('rejects lifecycle evidence without explicit GC observations', async function (scope: TestScope) {
        const result = await executeGarbageCollectionBenchmark(
            garbageCollectionBenchmark(
                function (context) {
                    return {
                        value: context
                            .measure(function () {
                                return 1;
                            })
                            .value
                    };
                },
                { ...shortLifecycle, garbageCollection: 'off' },
                10_000
            ),
            null
        );
        const measured = result.perTest[0]?.benchmark;
        scope.require.defined(measured);
        scope.require.defined(measured.lifecycle);
        const { garbageCollection: _evidence, measurement: _measurement, policy, ...lifecycle } = measured.lifecycle;
        const { garbageCollection: _policy, ...historicalPolicy } = policy;
        scope.assert.throws(function incompleteLifecycle() {
            benchmarkResultSchema.parse({ ...measured, lifecycle: { ...lifecycle, policy: historicalPolicy } });
        }, { name: 'ZodError' });
        return scope.assert.collect();
    })
]);
