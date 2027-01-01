import type { IsEqual } from 'type-fest';
import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import { defineResource, defineRuntime, withResource, withRuntime } from '../test/resources.entry-point.ts';
import {
    benchmark,
    cpuCalibration,
    threadCpuCollector,
    type BenchmarkContext,
    type SynchronousMeasure,
    type TestCase
} from './bench.entry-point.ts';

const fewEntries = 3;
const manyEntries = 300;

const fixture = defineResource({
    name: 'fixture',
    scope: 'per-case',
    requirements: [],
    acquire() {
        return { size: 2 };
    },
    dispose: null
});
const runtime = defineRuntime({ name: 'runtime', dimensions: {}, requirements: [], resources: {} });

type MeasuredSize = { readonly size: number; };

function measureSize(context: BenchmarkContext<SynchronousMeasure>): MeasuredSize {
    return { size: context.measure(Object).metrics.durationMicroseconds.provenance.unit.length };
}

export const testNode = suite('benchmark constructor types', [
    suite('context', [
        test('offers no workload to a benchmark with top-level budgets', function (scope) {
            const node = benchmark({
                title: 'single',
                run(context) {
                    scope.assert(types.lacksKey<typeof context, 'workload'>());
                    return measureSize(context);
                },
                budgets: { size: { maximum: 1 } }
            });
            scope.assert(types.equal<IsEqual<typeof node, TestCase>, true>());
            return scope.assert.collect();
        }),
        test('infers workload names and parameters from the rows', function (scope) {
            benchmark({
                title: 'rows',
                workloads: [
                    { name: 'few', parameters: { entries: fewEntries }, budgets: { size: { maximum: 1 } } },
                    { name: 'many', parameters: { entries: manyEntries }, budgets: { size: { maximum: 2 } } }
                ],
                run(context) {
                    scope.assert(types.equal<IsEqual<typeof context.workload.name, 'few' | 'many'>, true>());
                    scope.assert(
                        types.equal<
                            IsEqual<
                                typeof context.workload.parameters.entries,
                                typeof fewEntries | typeof manyEntries
                            >,
                            true
                        >()
                    );
                    return measureSize(context);
                }
            });
            return scope.assert.collect();
        }),
        test('infers resources and workloads inside a resource wrapper', function (scope) {
            benchmark({
                title: 'resource',
                workloads: [
                    { name: 'few', parameters: { entries: fewEntries }, budgets: { size: { maximum: 1 } } }
                ],
                run: withResource(fixture, function (context) {
                    scope.assert(types.equal<typeof context.resources.fixture.size, number>());
                    scope.assert(
                        types.equal<IsEqual<typeof context.workload.parameters.entries, typeof fewEntries>, true>()
                    );
                    return measureSize(context);
                })
            });
            return scope.assert.collect();
        }),
        test('keeps the context through nested wrappers', function (scope) {
            benchmark({
                title: 'nested wrappers',
                run: withRuntime(
                    runtime,
                    withResource(fixture, function (context) {
                        scope.assert(types.equal<typeof context.resources.fixture.size, number>());
                        scope.assert(types.equal<keyof typeof context.runtimes, 'runtime'>());
                        return measureSize(context);
                    })
                ),
                budgets: { size: { maximum: 1 } }
            });
            return scope.assert.collect();
        })
    ]),
    suite('limits', [
        test('accepts metrics that the collectors provide', function (scope) {
            scope.assert(types.acceptsCall, function () {
                return benchmark({
                    title: 'collected',
                    collectors: [ threadCpuCollector() ],
                    run(context) {
                        return context.measure(Object).metrics;
                    },
                    budgets: {
                        threadCpuTotalMicroseconds: { maximumRatio: 1, relativeTo: cpuCalibration() }
                    }
                });
            });
            return scope.assert.collect();
        }),
        test('rejects a limit for a metric of a missing collector', function (scope) {
            scope.assert(types.rejectsCall('no-matching-overload'), function () {
                return benchmark({
                    title: 'missing collector',
                    run(context) {
                        return context.measure(Object).metrics;
                    },
                    budgets: { threadCpuTotalMicroseconds: { maximum: 1 } }
                });
            });
            return scope.assert.collect();
        }),
        test('rejects a limit for a metric that run does not return', function (scope) {
            scope.assert(types.rejectsCall('no-matching-overload'), function () {
                return benchmark({ title: 'typo', run: measureSize, budgets: { sizes: { maximum: 1 } } });
            });
            return scope.assert.collect();
        }),
        test('rejects a diagnostic metric that run does not return', function (scope) {
            scope.assert(types.rejectsCall('no-matching-overload'), function () {
                return benchmark({
                    title: 'typo',
                    run: measureSize,
                    diagnosticMetrics: [ 'sizes' ],
                    budgets: { size: { maximum: 1 } }
                });
            });
            return scope.assert.collect();
        }),
        test('rejects an unknown metric inside a workload', function (scope) {
            scope.assert(types.rejectsCall('no-matching-overload'), function () {
                return benchmark({
                    title: 'typo',
                    run: measureSize,
                    workloads: [ { name: 'one', parameters: {}, budgets: { sizes: { maximum: 1 } } } ]
                });
            });
            return scope.assert.collect();
        }),
        test('rejects an unknown metric next to a resource wrapper', function (scope) {
            scope.assert(types.rejectsCall('no-matching-overload'), function () {
                return benchmark({
                    title: 'typo',
                    run: withResource(fixture, measureSize),
                    budgets: { sizes: { maximum: 1 } }
                });
            });
            return scope.assert.collect();
        }),
        test('rejects a ratio without a reference', function (scope) {
            scope.assert(types.rejectsCall('no-matching-overload'), function () {
                return benchmark({ title: 'ratio', run: measureSize, budgets: { size: { maximumRatio: 1 } } });
            });
            return scope.assert.collect();
        }),
        test('rejects top-level budgets next to workloads', function (scope) {
            scope.assert(types.rejectsCall('no-matching-overload'), function () {
                return benchmark({
                    title: 'both',
                    run: measureSize,
                    budgets: { size: { maximum: 1 } },
                    workloads: [ { name: 'one', parameters: {}, budgets: { size: { maximum: 1 } } } ]
                });
            });
            return scope.assert.collect();
        }),
        test('rejects workload parameters that are not JSON', function (scope) {
            scope.assert(types.rejectsCall('no-matching-overload'), function () {
                return benchmark({
                    title: 'parameters',
                    run: measureSize,
                    workloads: [
                        { name: 'one', parameters: { convert: String }, budgets: { size: { maximum: 1 } } }
                    ]
                });
            });
            return scope.assert.collect();
        })
    ])
]);
