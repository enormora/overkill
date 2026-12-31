import type { IsEqual } from 'type-fest';
import { suite, test } from '@overkill-dev/test';
import { types } from '@overkill-dev/type-test';
import {
    type readBenchmarkTimeline,
    timelineMeasurement,
    moduleMeasurement,
    benchmark,
    workload
} from '../test/bench.entry-point.ts';
import {
    type readBenchmarkTimeline as benchReadBenchmarkTimeline,
    timelineMeasurement as benchTimelineMeasurement,
    type ModuleSample,
    moduleMeasurement as benchModuleMeasurement,
    type MeasuredModuleImport,
    benchmark as benchBenchmark,
    workload as benchWorkload,
    type BenchmarkSample
} from './bench.entry-point.ts';

export const testNode = suite('Public benchmark authoring exports', [
    test('preserves module sample inference through composed standard exports', function (scope) {
        const measurement = timelineMeasurement(moduleMeasurement(), { maximumEvents: 64 });
        benchmark('composed import', {
            kind: 'startup',
            workloads: [ workload('one', {}) ],
            measurement,
            async measure({ sample }) {
                scope.assert(types.equal<IsEqual<typeof sample, BenchmarkSample<ModuleSample>>, true>());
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
        const timeline = benchTimelineMeasurement(benchModuleMeasurement(), { maximumEvents: 4096 });
        benchBenchmark('cold import', {
            kind: 'startup',
            workloads: [ benchWorkload('one', {}) ],
            measurement: timeline,
            async measure({ sample }) {
                scope.assert(types.equal<IsEqual<typeof sample, BenchmarkSample<ModuleSample>>, true>());
                scope.assert(types.lacksKey<typeof sample, 'measure'>());
                scope.assert(types.lacksKey<typeof sample, 'process'>());
                const synchronous = sample.timeline.span('synchronous', function () {
                    return 'value';
                });
                scope.assert(types.equal<typeof synchronous, string>());
                const pending = sample.timeline.span('async', async function () {
                    return 1;
                });
                scope.assert(types.equal<IsEqual<typeof pending, Promise<number>>, true>());
                const imported = await sample.importModule({
                    url: new URL('./entry.js', import.meta.url),
                    cwd: '.',
                    env: null,
                    nodeArguments: []
                });
                scope.assert(types.equal<IsEqual<typeof imported, MeasuredModuleImport>, true>());
                return { durationMicroseconds: imported.metrics.durationMicroseconds };
            },
            diagnosticMetrics: [],
            budgets: { one: { durationMicroseconds: { maximum: 1000 } } }
        });
        scope.assert(types.equal<IsEqual<typeof moduleMeasurement, typeof benchModuleMeasurement>, true>());
        scope.assert(
            types.equal<IsEqual<typeof timelineMeasurement, typeof benchTimelineMeasurement>, true>()
        );
        scope.assert(
            types.equal<IsEqual<typeof readBenchmarkTimeline, typeof benchReadBenchmarkTimeline>, true>()
        );
        return scope.assert.collect();
    })
]);
