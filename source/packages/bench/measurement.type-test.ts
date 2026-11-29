import type { IsEqual } from 'type-fest';
import { suite, test } from '../test/test.entry-point.ts';
import { types } from '../type-test/type-test.entry-point.ts';
import type * as standard from '../test/bench.entry-point.ts';
import { defineResource, withResource } from '../test/resources.entry-point.ts';
import type { IsAssignable } from '../../test-support/type-relations.ts';
import * as bench from './bench.entry-point.ts';

const entries = 3;
const operationCount = 2;
const asyncValue = 7;

declare const callUnderTest: bench.MeasurementSample['measure'];

export const testNode = suite('benchmark measurement authoring', [
    test('provides a process-only sample for process strategies', function (scope) {
        bench.benchmark('command', {
            kind: 'startup',
            workloads: [ bench.workload('one', {}) ],
            measurement: bench.processMeasurement({ instrumentation: 'off' }),
            async measure({ sample }) {
                scope.assert(types.equal<IsEqual<typeof sample, bench.BenchmarkSample<bench.ProcessSample>>, true>());
                scope.assert(types.lacksKey<typeof sample, 'measure'>());
                const measured = await sample.process({
                    command: [ 'node', 'cli.js' ],
                    cwd: '.',
                    env: null,
                    io: { kind: 'pipes' },
                    completion: { kind: 'exit', readiness: null, steps: [], expectedExitCodes: [ 0 ] }
                });
                scope.assert(types.equal<IsEqual<typeof measured, bench.MeasuredProcess>, true>());
                return { durationMicroseconds: measured.metrics.durationMicroseconds };
            },
            diagnosticMetrics: [],
            budgets: { one: { durationMicroseconds: { maximum: 100 } } }
        });
        scope.assert(types.equal<IsEqual<typeof standard.processMeasurement, typeof bench.processMeasurement>, true>());
        scope.assert(types.lacksKey<bench.MeasurementSample, 'process'>());
        return scope.assert.collect();
    }),
    test('infers workload parameters and synchronous region values', function (scope) {
        const node = bench.benchmark('serialize', {
            kind: 'runtime',
            workloads: [ bench.workload('small', { entries }) ],
            measurement: bench.wallClockMeasurement(),
            measure(context) {
                scope.assert(types.equal<IsEqual<typeof context.workload.parameters.entries, typeof entries>, true>());
                scope.assert(
                    types.equal<
                        IsEqual<typeof context.sample.cleanup, (callback: () => Promise<void> | void) => void>,
                        true
                    >()
                );
                scope.assert(
                    types.equal<
                        IsEqual<typeof standard.defaultBenchmarkLifecyclePolicy, bench.BenchmarkLifecyclePolicy>,
                        true
                    >()
                );
                const measured = context.sample.measure(function () {
                    return 'result';
                });
                scope.assert(types.equal<IsEqual<typeof measured, bench.Measured<string>>, true>());
                scope.assert(types.lacksKey<typeof context, 'assert'>());
                scope.assert(types.lacksKey<typeof context, 'plan'>());
                return { durationMicroseconds: measured.metrics.durationMicroseconds };
            },
            diagnosticMetrics: [],
            budgets: { small: { durationMicroseconds: { maximum: 100 } } }
        });
        scope.assert(types.equal<IsEqual<typeof node, bench.TestCase>, true>());
        scope.assert(types.equal<IsEqual<typeof standard.benchmark, typeof bench.benchmark>, true>());
        return scope.assert.collect();
    }),
    test('distinguishes async operations and strategies from synchronous regions', function (scope) {
        bench.benchmark('async operation', {
            kind: 'throughput',
            workloads: [ bench.workload('one', {}) ],
            measurement: bench.wallClockMeasurement(),
            async measure({ sample }) {
                const measured = sample.measure(async function () {
                    return asyncValue;
                });
                scope.assert(types.equal<IsEqual<typeof measured, Promise<bench.Measured<number>>>, true>());
                const result = await measured;
                return { operationsPerSecond: result.metrics.operationsPerSecond };
            },
            diagnosticMetrics: [],
            budgets: { one: { operationsPerSecond: { minimum: 1 } } }
        });
        bench.benchmark('async strategy', {
            kind: 'responsiveness',
            workloads: [ bench.workload('one', {}) ],
            measurement: bench.asyncMeasurementStrategy([ bench.runtimeHealthCollector() ]),
            async measure({ sample }) {
                const measured = sample.measure(operationCount, function () {
                    return true;
                });
                scope.assert(types.equal<IsEqual<typeof measured, Promise<bench.Measured<boolean>>>, true>());
                const result = await measured;
                return { value: Number(result.value) };
            },
            diagnosticMetrics: [],
            budgets: { one: { value: { maximum: 1 } } }
        });
        return scope.assert.collect();
    }),
    test('preserves metric results through resource wrappers', function (scope) {
        const resource = defineResource({
            name: 'fixture',
            scope: 'per-case',
            requirements: [],
            acquire() {
                return { size: 2 };
            },
            dispose() {
                return undefined;
            }
        });
        const measure = withResource<
            typeof resource,
            bench.BenchmarkMeasureContext<{ readonly size: number; }>,
            { readonly size: number; }
        >(resource, function (context) {
            scope.assert(types.equal<typeof context.resources.fixture.size, number>());
            const measured = context.sample.measure(function () {
                return context.resources.fixture.size;
            });
            return { size: measured.value };
        });
        scope.assert(types.equal<
            IsAssignable<
                typeof measure,
                (
                    context: bench.BenchmarkMeasureContext<{ readonly size: number; }>
                ) => Promise<{ readonly size: number; }>
            >,
            true
        >());
        bench.benchmark('contextual resource', {
            kind: 'memory',
            workloads: [ bench.workload('one', { size: operationCount }) ],
            measurement: bench.wallClockMeasurement(),
            measure: withResource<
                typeof resource,
                bench.BenchmarkMeasureContext<{ readonly size: typeof operationCount; }>,
                bench.BenchmarkMetrics
            >(resource, function (context) {
                scope.assert(
                    types.equal<IsEqual<typeof context.workload.parameters.size, typeof operationCount>, true>()
                );
                scope.assert(types.lacksKey<typeof context, 'assert'>());
                const measured = context.sample.measure(function () {
                    return context.resources.fixture.size;
                });
                return { size: measured.value };
            }),
            diagnosticMetrics: [],
            budgets: { one: { size: { maximum: operationCount } } }
        });
        scope.assert(types.rejectsCall('no-matching-overload'), function () {
            return callUnderTest('invalid');
        });
        scope.assert(types.rejectsCall('no-matching-overload'), function () {
            return callUnderTest(operationCount);
        });
        return scope.assert.collect();
    })
]);
