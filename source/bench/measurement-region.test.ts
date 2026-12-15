import { createDeterministicClock } from '@enormora/clock';
import { type TestScope, suite, test, testDouble } from '@overkill-dev/test';

import { createDefaultWorkId } from '../engine/identity.ts';
import { createAsyncMeasurementSample, createMeasurementSample, type SampleLifecycle } from './measurement-region.ts';
import { asyncMeasurementStrategy, measurementStrategy, wallClockMeasurement } from './measurement-strategy.ts';
import { availableMetric } from './metric-reading.ts';
import { runtimeHealthReadings } from './runtime-health-collector.ts';
import type {
    AsyncMeasurementSample,
    AsyncMeasurementStrategy,
    AsyncMetricCollector,
    MeasurementSample,
    MeasurementStrategy,
    MetricCollector
} from './measurement-types.ts';
import { measurementContext, type MeasurementContext } from './measurement-context.ts';
import { createMeasurementDeadline } from './measurement-shutdown.ts';

const unavailable = { kind: 'unavailable', reason: 'In-memory test target.' } as const;

const fixedMeasurementContext: MeasurementContext = {
    invocation: {
        execution: 'measurement-region-test',
        work: createDefaultWorkId({ file: null, title: 'region', suite: [], params: null }),
        attempt: { index: 0 },
        phase: 'measured',
        index: 0
    },
    target: {
        identity: {
            name: 'test',
            version: '1',
            scope: 'executing-runtime',
            semantics: {},
            clock: 'fixed',
            instance: 'test',
            document: null
        },
        normalization: 'raw',
        nowMicroseconds: testDouble.returns(0),
        garbageCollection: unavailable,
        cooldown: unavailable
    },
    collectorTiming: {
        nowMilliseconds: testDouble.returns(0),
        startShutdown() {
            const clock = createDeterministicClock({ initialUnixEpochMicroseconds: 0n });
            return createMeasurementDeadline(clock, 2000);
        }
    },
    infrastructureError() {
        return undefined;
    },
    record() {
        return undefined;
    }
};

function advancingMeasurementContext(): MeasurementContext {
    let now = 0;
    return {
        ...fixedMeasurementContext,
        target: {
            ...fixedMeasurementContext.target,
            nowMicroseconds() {
                now += 1;
                return now;
            }
        }
    };
}

function createUnitMeasurementSample(
    strategy: MeasurementStrategy,
    signal: AbortSignal
): SampleLifecycle<MeasurementSample> {
    return measurementContext.run(advancingMeasurementContext(), createMeasurementSample, strategy, signal);
}

function createUnitAsyncMeasurementSample(
    strategy: AsyncMeasurementStrategy,
    signal: AbortSignal
): SampleLifecycle<AsyncMeasurementSample> {
    return measurementContext.run(advancingMeasurementContext(), createAsyncMeasurementSample, strategy, signal);
}

function trackedCollector(name: string, record: (event: string) => void, disposalError: Error | null): MetricCollector {
    const metric = { name, collector: name, scope: 'custom' as const, unit: 'count' };
    return {
        version: '1',
        name,
        mode: 'sync',
        metrics: [ metric ],
        prepare(context) {
            context.cleanup.defer(function releaseCollector() {
                record(`dispose:${name}`);
                if (disposalError !== null) {
                    throw disposalError;
                }
            });

            record(`prepare:${name}`);
            return {
                start() {
                    record(`start:${name}`);
                },
                stop() {
                    record(`stop:${name}`);
                },
                finalize(finalization) {
                    record(`complete:${name}`);
                    return finalization.readings({ [name]: availableMetric(1, metric) });
                }
            };
        }
    };
}

function actionError(action: () => unknown): unknown {
    try {
        return action();
    } catch (error: unknown) {
        return error;
    }
}

export const testNode = suite('measurement regions and collectors', [
    test('marks throughput unavailable when the wall clock cannot resolve the region', function (scope) {
        const { sample } = measurementContext.run(
            fixedMeasurementContext,
            createMeasurementSample,
            wallClockMeasurement(),
            scope.signal
        );
        const measured = sample.measure(testDouble.returns(3));
        scope.assert.equal(measured.metrics.operationsPerSecond.availability, 'unavailable');
        return scope.assert.collect();
    }),
    test('awaits asynchronous values and preserves asynchronous disposal failures', async function (scope) {
        const measured = await createUnitAsyncMeasurementSample(asyncMeasurementStrategy([]), scope.signal)
            .sample
            .measure(async function () {
                return 7;
            });
        scope.assert.equal(measured.value, 7);
        const failure = new Error('disposal');
        const strategy = asyncMeasurementStrategy([ trackedCollector('failure', function () {
            return undefined;
        }, failure) ]);
        await scope.assert.rejects(async function () {
            return createUnitAsyncMeasurementSample(strategy, scope.signal).sample.measure(function () {
                return 1;
            });
        }, { exact: failure });
        return scope.assert.collect();
    }),
    test('disposes asynchronous collectors after preparation and action failures', async function (scope) {
        const events: string[] = [];
        const failure = new Error('async preparation');
        const collector: AsyncMetricCollector = {
            version: '1',
            name: 'failure',
            mode: 'async',
            metrics: [],
            async prepare() {
                throw failure;
            }
        };
        const strategy = asyncMeasurementStrategy([
            trackedCollector('prepared', function (event) {
                events.push(event);
            }, null),
            collector
        ]);
        await scope.assert.rejects(async function () {
            return createUnitAsyncMeasurementSample(strategy, scope.signal).sample.measure(function () {
                return 1;
            });
        }, { exact: failure });
        scope.assert.deepEqual(events, [ 'prepare:prepared', 'complete:prepared', 'dispose:prepared' ]);
        await scope.assert.rejects(async function () {
            return createUnitMeasurementSample(wallClockMeasurement(), scope.signal).sample.measure(async function () {
                throw failure;
            });
        }, { exact: failure });
        await scope.assert.rejects(async function () {
            return createUnitAsyncMeasurementSample(asyncMeasurementStrategy([]), scope.signal).sample.measure(
                async function () {
                    throw failure;
                }
            );
        }, { exact: failure });
        return scope.assert.collect();
    }),
    test('rejects asynchronous cancellation before preparing collectors', async function (scope) {
        const failure = new Error('cancelled');
        const collector: AsyncMetricCollector = {
            version: '1',
            name: 'observer',
            mode: 'async',
            metrics: [],
            async prepare() {
                throw new Error('A cancelled region must not prepare collectors.');
            }
        };
        await scope.assert.rejects(async function () {
            return createUnitAsyncMeasurementSample(asyncMeasurementStrategy([ collector ]), AbortSignal.abort(failure))
                .sample
                .measure(testDouble.returns(1));
        }, { exact: failure });
        return scope.assert.collect();
    }),
    test('rejects invalid region callbacks and operations before collector acquisition', function (scope) {
        const events: string[] = [];
        const strategy = measurementStrategy([ trackedCollector('unused', function (event) {
            events.push(event);
        }, null) ]);
        for (const count of [ -1, 0.5, Number.POSITIVE_INFINITY ]) {
            scope.assert.throws(function () {
                return createUnitMeasurementSample(strategy, scope.signal).sample.measure(count, function () {
                    return 1;
                });
            }, { type: TypeError });
        }
        scope.assert.throws(function () {
            const lifecycle = createUnitMeasurementSample(strategy, scope.signal);
            Reflect.apply(lifecycle.sample.measure, undefined, [ 1, null ]);
        }, { type: TypeError });
        scope.assert.deepEqual(events, []);
        return scope.assert.collect();
    }),
    test(
        'cancellation during async preparation disposes collectors before invoking work',
        async function (scope) {
            const controller = new AbortController();
            const cancelled = new Error('cancelled during preparation');
            const counts = { actions: 0, disposed: 0 };
            const collector: AsyncMetricCollector = {
                version: '1',
                name: 'cancelled',
                mode: 'async',
                metrics: [],
                async prepare(context) {
                    context.cleanup.defer(async function releaseCollector() {
                        counts.disposed += 1;
                    });

                    await Promise.resolve();
                    controller.abort(cancelled);
                    return {
                        start() {
                            return undefined;
                        },
                        stop() {
                            return undefined;
                        },
                        async finalize(finalization) {
                            return finalization.readings({});
                        }
                    };
                }
            };
            const lifecycle = createUnitAsyncMeasurementSample(
                asyncMeasurementStrategy([ collector ]),
                controller.signal
            );
            await scope.assert.rejects(async function () {
                return lifecycle.sample.measure(function () {
                    counts.actions += 1;
                });
            }, { exact: cancelled });
            scope.assert.equal(counts.actions, 0);
            scope.assert.equal(counts.disposed, 1);
            return scope.assert.collect();
        }
    ),
    test('empty runtime histograms remain unavailable rather than zero', function (scope) {
        const readings = runtimeHealthReadings([ null, null, 0, 0, 0 ]);
        scope.assert.equal(readings.eventLoopDelayMeanMicroseconds?.availability, 'unavailable');
        scope.assert.equal(readings.eventLoopDelayMaximumMicroseconds?.availability, 'unavailable');
        scope.assert.equal(readings.gcObservedCount?.availability, 'available');
        return scope.assert.collect();
    }),
    test('preserves synchronous operation results and runs collectors outside the action', function (scope) {
        const events: string[] = [];
        const lifecycle = createUnitMeasurementSample(
            measurementStrategy([
                trackedCollector('first', function (event) {
                    events.push(event);
                }, null),
                trackedCollector('second', function (event) {
                    events.push(event);
                }, null)
            ]),
            scope.signal
        );
        const measured = lifecycle.sample.measure(4, function () {
            events.push('action');
            return 7;
        });
        lifecycle.ensureMeasured();
        scope.assert.false(measured instanceof Promise);
        scope.assert.equal(measured.value, 7);
        scope.assert.deepEqual(events, [
            'prepare:first',
            'prepare:second',
            'start:first',
            'start:second',
            'action',
            'stop:first',
            'stop:second',
            'complete:first',
            'complete:second',
            'dispose:second',
            'dispose:first'
        ]);
        scope.assert.equal(measured.metrics.operationsPerSecond.availability, 'available');
        scope.assert.equal(measured.metrics.durationMicroseconds.provenance.unit, 'microseconds');
        return scope.assert.collect();
    }),
    test('invokes asynchronous actions once and awaits their completion', async function (scope) {
        let calls = 0;
        const lifecycle = createUnitMeasurementSample(wallClockMeasurement(), scope.signal);
        const promised = lifecycle.sample.measure(async function () {
            calls += 1;
            return 3;
        });
        scope.assert.true(promised instanceof Promise);
        const measured = await promised;
        scope.assert.equal(measured.value, 3);
        scope.assert.equal(calls, 1);
        return scope.assert.collect();
    }),
    test('preserves action and disposal errors with reverse cleanup', function (scope: TestScope) {
        const events: string[] = [];
        const [ primary, secondary ] = [ new Error('action'), new Error('disposal') ];
        const lifecycle = createUnitMeasurementSample(
            measurementStrategy([
                trackedCollector('first', function (event) {
                    events.push(event);
                }, null),
                trackedCollector('second', function (event) {
                    events.push(event);
                }, secondary)
            ]),
            scope.signal
        );
        const caught = actionError(function () {
            lifecycle.sample.measure(function () {
                throw primary;
            });
        });
        scope.require.instanceOf(caught, AggregateError);
        scope.assert.deepEqual(caught.errors, [ primary, secondary ]);
        scope.assert.deepEqual(events.slice(-2), [ 'dispose:second', 'dispose:first' ]);
        return scope.assert.collect();
    }),
    test('disposes prepared collectors when a later collector fails to prepare', function (scope) {
        const events: string[] = [];
        const error = new Error('prepare');
        const failure: MetricCollector = {
            ...trackedCollector('second', function (event) {
                events.push(event);
            }, null),
            prepare() {
                throw error;
            }
        };
        const lifecycle = createUnitMeasurementSample(
            measurementStrategy([
                trackedCollector('first', function (event) {
                    events.push(event);
                }, null),
                failure
            ]),
            scope.signal
        );
        scope.assert.throws(function () {
            return lifecycle.sample.measure(function () {
                return 1;
            });
        }, { exact: error });
        scope.assert.deepEqual(events, [ 'prepare:first', 'complete:first', 'dispose:first' ]);
        return scope.assert.collect();
    }),
    test('rejects cancellation and invalid operation counts before invoking work', function (scope) {
        const signal = AbortSignal.abort(new Error('cancelled'));
        let calls = 0;
        scope.assert.throws(function () {
            return createUnitMeasurementSample(wallClockMeasurement(), signal).sample.measure(function () {
                calls += 1;
            });
        }, { message: 'cancelled' });
        scope.assert.throws(
            function () {
                return createUnitMeasurementSample(wallClockMeasurement(), scope.signal).sample.measure(0, function () {
                    calls += 1;
                });
            },
            { type: TypeError }
        );
        scope.assert.equal(calls, 0);
        return scope.assert.collect();
    }),
    test('awaits collector start and stop around the operation', async function (scope) {
        const events: string[] = [];
        const collector: AsyncMetricCollector = {
            version: '1',
            name: 'readiness',
            mode: 'async',
            metrics: [],
            async prepare(context) {
                context.cleanup.defer(async function releaseCollector() {
                    events.push('released');
                });

                return {
                    async start() {
                        await Promise.resolve();
                        events.push('ready');
                    },
                    async stop() {
                        await Promise.resolve();
                        events.push('stopped');
                    },
                    async finalize(finalization) {
                        events.push('finalized');
                        return finalization.readings({});
                    }
                };
            }
        };
        const lifecycle = createUnitAsyncMeasurementSample(asyncMeasurementStrategy([ collector ]), scope.signal);
        await lifecycle.sample.measure(function () {
            events.push('operation');
        });
        scope.assert.deepEqual(events, [ 'ready', 'operation', 'stopped', 'finalized', 'released' ]);
        return scope.assert.collect();
    }),
    test('stops partially started collectors once before release', function (scope) {
        const events: string[] = [];
        const failure = new Error('start failed');
        const first = trackedCollector('first', function (event) {
            events.push(event);
        }, null);
        const second: MetricCollector = {
            version: '1',
            name: 'second',
            mode: 'sync',
            metrics: [],
            prepare(context) {
                context.cleanup.defer(function releaseCollector() {
                    events.push('dispose:second');
                });

                return {
                    start() {
                        events.push('start:second');
                        throw failure;
                    },
                    stop() {
                        events.push('stop:second');
                    },
                    finalize(finalization) {
                        return finalization.readings({});
                    }
                };
            }
        };
        const lifecycle = createUnitMeasurementSample(measurementStrategy([ first, second ]), scope.signal);
        scope.assert.throws(function () {
            lifecycle.sample.measure(function () {
                events.push('operation');
            });
        }, { exact: failure });
        scope.assert.deepEqual(events, [
            'prepare:first',
            'start:first',
            'start:second',
            'stop:first',
            'stop:second',
            'complete:first',
            'dispose:second',
            'dispose:first'
        ]);
        return scope.assert.collect();
    })
]);
