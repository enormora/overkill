import type { IsEqual } from 'type-fest';
import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import type { processMeasurement, defaultBenchmarkLifecyclePolicy, benchmark } from '../test/bench.entry-point.ts';
import { withResource, defineResource } from '../test/resources.entry-point.ts';
import type { IsAssignable } from '../../test-support/type-relations.ts';
import {
    type MeasurementSample,
    type Measured,
    benchmark as benchBenchmark,
    workload,
    processMeasurement as benchProcessMeasurement,
    type ProcessSample,
    type BenchmarkSample,
    type BenchmarkMeasureContext,
    type BenchmarkMetrics,
    type MeasuredProcess,
    wallClockMeasurement,
    asyncMeasurementStrategy,
    type BenchmarkLifecyclePolicy,
    type TestCase,
    runtimeHealthCollector
} from './bench.entry-point.ts';

const entries = 3;
const operationCount = 2;
const asyncValue = 7;

declare const callUnderTest: MeasurementSample['measure'];

export const testNode = suite('benchmark measurement authoring', [
    test('provides a process-only sample for process strategies', function (scope) {
        benchBenchmark('command', {
            kind: 'startup',
            workloads: [ workload('one', {}) ],
            measurement: benchProcessMeasurement({ instrumentation: 'off' }),
            async measure({ sample }) {
                scope.assert(types.equal<IsEqual<typeof sample, BenchmarkSample<ProcessSample>>, true>());
                scope.assert(types.lacksKey<typeof sample, 'measure'>());
                const measured = await sample.process({
                    command: [ 'node', 'cli.js' ],
                    cwd: '.',
                    env: null,
                    io: { kind: 'pipes' },
                    completion: { kind: 'exit', readiness: null, steps: [], expectedExitCodes: [ 0 ] }
                });
                scope.assert(types.equal<IsEqual<typeof measured, MeasuredProcess>, true>());
                return { durationMicroseconds: measured.metrics.durationMicroseconds };
            },
            diagnosticMetrics: [],
            budgets: { one: { durationMicroseconds: { maximum: 100 } } }
        });
        scope.assert(types.equal<IsEqual<typeof processMeasurement, typeof benchProcessMeasurement>, true>());
        scope.assert(types.lacksKey<MeasurementSample, 'process'>());
        return scope.assert.collect();
    }),
    test('infers workload parameters and synchronous region values', function (scope) {
        const node = benchBenchmark('serialize', {
            kind: 'runtime',
            workloads: [ workload('small', { entries }) ],
            measurement: wallClockMeasurement(),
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
                        IsEqual<typeof defaultBenchmarkLifecyclePolicy, BenchmarkLifecyclePolicy>,
                        true
                    >()
                );
                const measured = context.sample.measure(function () {
                    return 'result';
                });
                scope.assert(types.equal<IsEqual<typeof measured, Measured<string>>, true>());
                scope.assert(types.lacksKey<typeof context, 'assert'>());
                scope.assert(types.lacksKey<typeof context, 'plan'>());
                return { durationMicroseconds: measured.metrics.durationMicroseconds };
            },
            diagnosticMetrics: [],
            budgets: { small: { durationMicroseconds: { maximum: 100 } } }
        });
        scope.assert(types.equal<IsEqual<typeof node, TestCase>, true>());
        scope.assert(types.equal<IsEqual<typeof benchmark, typeof benchBenchmark>, true>());
        return scope.assert.collect();
    }),
    test('distinguishes async operations and strategies from synchronous regions', function (scope) {
        benchBenchmark('async operation', {
            kind: 'throughput',
            workloads: [ workload('one', {}) ],
            measurement: wallClockMeasurement(),
            async measure({ sample }) {
                const measured = sample.measure(async function () {
                    return asyncValue;
                });
                scope.assert(types.equal<IsEqual<typeof measured, Promise<Measured<number>>>, true>());
                const result = await measured;
                return { operationsPerSecond: result.metrics.operationsPerSecond };
            },
            diagnosticMetrics: [],
            budgets: { one: { operationsPerSecond: { minimum: 1 } } }
        });
        benchBenchmark('async strategy', {
            kind: 'responsiveness',
            workloads: [ workload('one', {}) ],
            measurement: asyncMeasurementStrategy([ runtimeHealthCollector() ]),
            async measure({ sample }) {
                const measured = sample.measure(operationCount, function () {
                    return true;
                });
                scope.assert(types.equal<IsEqual<typeof measured, Promise<Measured<boolean>>>, true>());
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
            BenchmarkMeasureContext<{ readonly size: number; }>,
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
                    context: BenchmarkMeasureContext<{ readonly size: number; }>
                ) => Promise<{ readonly size: number; }>
            >,
            true
        >());
        benchBenchmark('contextual resource', {
            kind: 'memory',
            workloads: [ workload('one', { size: operationCount }) ],
            measurement: wallClockMeasurement(),
            measure: withResource<
                typeof resource,
                BenchmarkMeasureContext<{ readonly size: typeof operationCount; }>,
                BenchmarkMetrics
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
