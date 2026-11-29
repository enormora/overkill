import type { IsEqual } from 'type-fest';
import { suite, test } from '../test/test.entry-point.ts';
import { types } from '../type-test/type-test.entry-point.ts';
import * as standard from '../test/bench.entry-point.ts';
import * as bench from './bench.entry-point.ts';

const calibration = bench.cpuCalibration();
const strategies = [
    standard.timelineMeasurement(standard.rawMeasurement(standard.moduleMeasurement()), { maximumEvents: 64 }),
    standard.timelineMeasurement(
        standard.calibratedMeasurement(standard.moduleMeasurement(), {
            durationMicroseconds: { calibration, scaling: 'proportional' }
        }),
        { maximumEvents: 64 }
    ),
    standard.calibratedMeasurement(standard.timelineMeasurement(standard.moduleMeasurement(), { maximumEvents: 64 }), {
        durationMicroseconds: { calibration, scaling: 'proportional' }
    })
] as const;

export const testNode = suite('Public benchmark authoring exports', [
    test('preserves module sample inference through composed standard exports', function (scope) {
        const measurement = strategies[0] as (typeof strategies)[number];
        standard.benchmark('composed import', {
            kind: 'startup',
            workloads: [ standard.workload('one', {}) ],
            measurement,
            async measure({ sample }) {
                scope.assert(types.equal<IsEqual<typeof sample, bench.BenchmarkSample<bench.ModuleSample>>, true>());
                scope.assert(types.lacksKey<typeof sample, 'measure'>());
                scope.assert(types.lacksKey<typeof sample, 'process'>());
                const imported = await sample.importModule({
                    url: new URL('./entry.js', import.meta.url),
                    cwd: '.',
                    env: null,
                    nodeArguments: []
                });
                return { durationMicroseconds: imported.metrics.durationMicroseconds };
            },
            diagnosticMetrics: [],
            budgets: { one: { durationMicroseconds: { maximum: 1 } } }
        });
        return scope.assert.collect();
    }),
    test('preserves module samples and authored timeline return types through wrappers', function (scope) {
        bench.benchmark('cold import', {
            kind: 'startup',
            workloads: [ bench.workload('one', {}) ],
            measurement: bench.rawMeasurement(
                bench.timelineMeasurement(bench.moduleMeasurement(), { maximumEvents: 4096 })
            ),
            async measure({ sample }) {
                scope.assert(types.equal<IsEqual<typeof sample, bench.BenchmarkSample<bench.ModuleSample>>, true>());
                scope.assert(types.lacksKey<typeof sample, 'measure'>());
                scope.assert(types.lacksKey<typeof sample, 'process'>());
                const synchronous = sample.timeline.span('synchronous', function () {
                    return 'value';
                });
                scope.assert(types.equal<typeof synchronous, string>());
                const pending = sample.timeline.span('async', async function () {
                    return await Promise.resolve(1);
                });
                scope.assert(types.equal<IsEqual<typeof pending, Promise<number>>, true>());
                const imported = await sample.importModule({
                    url: new URL('./entry.js', import.meta.url),
                    cwd: '.',
                    env: null,
                    nodeArguments: []
                });
                scope.assert(types.equal<IsEqual<typeof imported, bench.MeasuredModuleImport>, true>());
                return { durationMicroseconds: imported.metrics.durationMicroseconds };
            },
            diagnosticMetrics: [],
            budgets: { one: { durationMicroseconds: { maximum: 1000 } } }
        });
        scope.assert(types.equal<IsEqual<typeof standard.moduleMeasurement, typeof bench.moduleMeasurement>, true>());
        scope.assert(
            types.equal<IsEqual<typeof standard.timelineMeasurement, typeof bench.timelineMeasurement>, true>()
        );
        scope.assert(
            types.equal<IsEqual<typeof standard.readBenchmarkTimeline, typeof bench.readBenchmarkTimeline>, true>()
        );
        return scope.assert.collect();
    })
]);
