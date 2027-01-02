import type { IsEqual } from 'type-fest';
import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import {
    benchmark,
    commandBenchmark,
    runtimeHealthCollector,
    threadCpuCollector,
    type BenchmarkContext,
    type CommandMeasure,
    type Measured,
    type MetricReading,
    type SynchronousMeasure
} from './bench.entry-point.ts';

const operationCount = 2;
const asyncValue = 7;
const limits = { durationMicroseconds: { maximum: 100 } };

declare const measureUnderTest: SynchronousMeasure;
declare const measureCommand: CommandMeasure<'off'>;
declare const measureNodeCommand: CommandMeasure<'node'>;

export const testNode = suite('benchmark measurement types', [
    test('returns the value of a synchronous operation directly', function (scope) {
        const measured = measureUnderTest(function () {
            return 'result';
        });
        scope.assert(types.equal<IsEqual<typeof measured, Measured<string>>, true>());
        return scope.assert.collect();
    }),
    test('returns a promise for an asynchronous operation', function (scope) {
        const measured = measureUnderTest(async function () {
            return asyncValue;
        });
        scope.assert(types.equal<IsEqual<typeof measured, Promise<Measured<number>>>, true>());
        return scope.assert.collect();
    }),
    test('returns a promise for every operation when a collector is asynchronous', function (scope) {
        benchmark({
            title: 'asynchronous collector',
            collectors: [ runtimeHealthCollector() ],
            async run(context) {
                const pending = context.measure(operationCount, function () {
                    return true;
                });
                scope.assert(
                    types.equal<IsEqual<typeof pending extends Promise<unknown> ? true : false, true>, true>()
                );
                const measured = await pending;
                return measured.metrics;
            },
            budgets: limits
        });
        return scope.assert.collect();
    }),
    test('names the metrics of a collector', function (scope) {
        benchmark({
            title: 'collector',
            collectors: [ threadCpuCollector() ],
            run(context) {
                const { metrics } = context.measure(Object);
                scope.assert(types.equal<typeof metrics.threadCpuTotalMicroseconds, MetricReading>());
                scope.assert(types.lacksKey<typeof metrics, 'processCpuTotalMicroseconds'>());
                return metrics;
            },
            budgets: limits
        });
        return scope.assert.collect();
    }),
    test('measures commands instead of functions', function (scope) {
        commandBenchmark({
            title: 'command',
            async run(context) {
                scope.assert(types.equal<IsEqual<typeof context, BenchmarkContext<CommandMeasure<'off'>>>, true>());
                const measured = await context.measure({ command: 'node', arguments: [ 'cli.js' ] });
                scope.assert(types.equal<typeof measured.output.kind, 'pipes'>());
                return measured.metrics;
            },
            budgets: limits
        });
        return scope.assert.collect();
    }),
    test('provides terminal output for a command in a terminal', async function (scope) {
        const measured = await measureCommand({
            command: 'node',
            io: { kind: 'pty', name: 'xterm', columns: operationCount, rows: operationCount }
        });
        scope.assert(types.equal<typeof measured.output.kind, 'terminal'>());
        return scope.assert.collect();
    }),
    test('offers readings from inside the child only with Node instrumentation', async function (scope) {
        const plain = await measureCommand({ command: 'node' });
        const instrumented = await measureNodeCommand({ command: 'node' });
        scope.assert(types.equal<typeof plain.metrics.cpuTotalMicroseconds, MetricReading>());
        scope.assert(types.equal<typeof plain.metrics.peakResidentSetBytes, MetricReading>());
        scope.assert(types.lacksKey<typeof plain.metrics, 'processCpuTotalMicroseconds'>());
        scope.assert(types.equal<typeof instrumented.metrics.processCpuTotalMicroseconds, MetricReading>());
        return scope.assert.collect();
    }),
    test('requires an operation', function (scope) {
        scope.assert(types.rejectsCall('no-matching-overload'), function () {
            return measureUnderTest('invalid');
        });
        scope.assert(types.rejectsCall('no-matching-overload'), function () {
            return measureUnderTest(operationCount);
        });
        return scope.assert.collect();
    })
]);
