import {
    type CalibrationResource,
    availableMetric,
    benchmark as subjectBenchmark,
    defineCalibrationResource,
    suite as subjectSuite,
    defaultSamplingPolicy
} from '../../../packages/bench/bench.entry-point.ts';
import { defineResource, withResource } from '../../../packages/test/resources.entry-point.ts';

const ticks = defineResource({
    name: 'reference ticks',
    scope: 'shared-per-worker',
    requirements: [],
    dispose: null,
    acquire() {
        return 200;
    }
});
function referenceCalibration(name: string): CalibrationResource {
    return defineCalibrationResource({
        workload: { name, parameters: { iterations: 1 } },
        version: '1',
        unit: 'ticks',
        dependencies: { ticks },
        run(context) {
            const measured = context.measure(function referenceTicks() {
                return context.dependencies.ticks;
            });
            return availableMetric(measured.value, { collector: 'reference ticks', scope: 'custom', unit: 'ticks' });
        },
        sampling: { ...defaultSamplingPolicy, minimumSamples: 128, maximumSamples: 128 },
        lifecycle: { garbageCollection: 'off', warmupSamples: 0, cooldown: { mode: 'off' } }
    });
}
const calibration = referenceCalibration('reference ticks');
const secondCalibration = referenceCalibration('second reference ticks');
const unrelated = defineResource({
    name: 'unrelated benchmark fixture',
    scope: 'per-case',
    requirements: [],
    dispose: null,
    acquire() {
        throw new Error('Benchmark fixtures must not be acquired during calibration capture.');
    }
});
const options = {
    sampling: { ...defaultSamplingPolicy, minimumSamples: 2, maximumSamples: 2 },
    lifecycle: { garbageCollection: 'off', warmupSamples: 0, cooldown: { mode: 'off' } }
} as const;
export const testNode = subjectSuite('normalization', [
    subjectBenchmark({
        title: 'normalized metric',
        ...options,
        budgets: {
            value: { maximumRatio: 0.75, relativeTo: calibration, statistic: { kind: 'observed-maximum' } }
        },
        run(context) {
            return {
                value: context
                    .measure(function measuredValue() {
                        return 100;
                    })
                    .value
            };
        }
    }),
    subjectBenchmark({
        title: 'mixed normalized and raw metrics',
        ...options,
        budgets: {
            value: { maximumRatio: 0.75, relativeTo: calibration, statistic: { kind: 'observed-maximum' } },
            constructor: { maximum: 150, statistic: { kind: 'observed-maximum' as const } }
        },
        run(context) {
            const { value } = context
                .measure(function measuredValue() {
                    return 100;
                });
            return { value, constructor: value };
        }
    }),
    subjectBenchmark({
        title: 'capture multiple references',
        ...options,
        budgets: {
            value: { maximumRatio: 0.75, relativeTo: calibration },
            second: { maximumRatio: 0.75, relativeTo: secondCalibration }
        },
        run(context) {
            const { value } = context
                .measure(function measuredValue() {
                    return 100;
                });
            return { value, second: value };
        }
    }),
    subjectBenchmark({
        title: 'capture skips benchmark fixtures',
        ...options,
        budgets: { value: { maximumRatio: 0.75, relativeTo: calibration } },
        run: withResource(
            unrelated,
            function benchmarkMustNotRun(context): { readonly value: number; } {
                throw new Error(
                    context.signal.aborted
                        ? 'Cancelled'
                        : 'Benchmark callbacks must not execute during calibration capture.'
                );
            }
        )
    })
]);
