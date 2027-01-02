import { suite, table, test } from '@overkill-dev/test';

import type { BenchmarkScope } from '../test-backbone/test-node.ts';
import { calibrationScope, calibrationSnapshot } from '../test-support/calibration-fixture.ts';
import { captureRejectedError } from '../test-support/captured-error.ts';
import { referenceResource, options } from '../test-support/normalized-machine.ts';
import {
    cpuCalibration,
    type BenchmarkExecutionResult,
    type CalibrationResource,
    type MetricBudget
} from '../packages/bench/bench.entry-point.ts';
import { startResources } from '../packages/resources/resources.entry-point.ts';
import { resolveBenchmarkDefinition, type ResolvedBenchmarkDefinition } from './benchmark-definition-resolution.ts';
import { calibrationResourceKey, collectBenchmarkNormalization } from './benchmark-normalization.ts';
import { wallClockMeasurement } from './measurement-strategy.ts';

const reference = calibrationSnapshot(Array.from({ length: 128 }, function () {
    return 100;
}));
function createReference(): CalibrationResource {
    return referenceResource(200, function () {
        return undefined;
    });
}
function definitionWithLimits(limits: Readonly<Record<string, MetricBudget>>): ResolvedBenchmarkDefinition {
    return resolveBenchmarkDefinition({
        ...options,
        kind: 'function',
        selection: { kind: 'named', workloads: [ { name: 'one', parameters: {}, budgets: limits } ] },
        measurement: wallClockMeasurement(),
        timeline: null,
        diagnosticMetrics: []
    });
}
function withBaselines(scope: BenchmarkScope): BenchmarkScope {
    const environment = scope.benchmarkEnvironment;
    const normalization = environment?.normalization ?? null;
    if (environment === null || normalization === null) {
        throw new Error('Expected a calibration environment.');
    }
    return {
        ...scope,
        benchmarkEnvironment: {
            ...environment,
            normalization: { ...normalization, comparesBaselines: true }
        }
    };
}
const comparableSession = {
    async collect() {
        return { kind: 'comparable', snapshot: reference };
    }
};
const sharedReference = createReference();
const plainLimit = { durationMicroseconds: { maximum: 1 } };
const ratioLimit = { value: { maximumRatio: 2, relativeTo: sharedReference } };

export const testNode = suite('benchmark normalization', [
    table({
        title: 'calibrates only the metrics that need a reference',
        cases: [
            { name: 'plain limit', limits: plainLimit, comparesBaselines: false, calibrated: [] },
            {
                name: 'plain limit with baselines',
                limits: plainLimit,
                comparesBaselines: true,
                calibrated: [ 'durationMicroseconds' ]
            },
            {
                name: 'plain and ratio limits',
                limits: { ...plainLimit, ...ratioLimit },
                comparesBaselines: false,
                calibrated: [ 'value' ]
            }
        ],
        caseTitle(input) {
            return input.name;
        },
        async test(scope) {
            const { limits, comparesBaselines, calibrated } = scope.parameters;
            const measured = calibrationScope(reference, scope.cleanup, scope.signal);
            const handles = Object.fromEntries([ cpuCalibration(), sharedReference ].map(function session(calibration) {
                return [ calibrationResourceKey({ calibration, scaling: 'proportional' }), comparableSession ];
            }));
            const evidence = await collectBenchmarkNormalization(
                comparesBaselines ? withBaselines(measured) : measured,
                handles,
                definitionWithLimits(limits)
            );
            scope.assert.deepEqual(Object.keys(evidence?.metrics ?? {}), calibrated);
            return scope.assert.collect();
        }
    }),
    test('retains non-Error cancellation reasons from calibration sessions', async function (scope) {
        const calibration = createReference();
        const cancellation = AbortSignal.abort('reference cancelled');
        const handles = {
            [calibrationResourceKey({ calibration, scaling: 'proportional' })]: {
                async collect() {
                    cancellation.throwIfAborted();
                    return { kind: 'comparable', snapshot: reference };
                }
            }
        };
        const retained: BenchmarkExecutionResult[] = [];
        const failure = await captureRejectedError(async function () {
            return await collectBenchmarkNormalization(
                {
                    ...calibrationScope(reference, scope.cleanup, scope.signal),
                    async updateResult(result) {
                        retained.push(result);
                    }
                },
                handles,
                definitionWithLimits({ value: { maximumRatio: 2, relativeTo: calibration } })
            );
        });
        scope.assert.equal(failure?.message, 'reference cancelled');
        scope.assert.deepEqual(
            retained.map(function (result) {
                return { status: result.status, comparability: result.normalization?.comparability };
            }),
            [ { status: 'incomplete', comparability: { kind: 'non-comparable', reason: 'reference cancelled' } } ]
        );
        return scope.assert.collect();
    }),
    table({
        title: 'retains calibration evidence after losing runner context',
        cases: [ false, true ],
        caseTitle(cached) {
            return cached ? 'cached' : 'new';
        },
        async test(scope) {
            const definition = definitionWithLimits(ratioLimit);
            await using resources = await startResources({
                resources: { calibration: sharedReference },
                signal: scope.signal
            });
            const handles = {
                [calibrationResourceKey({ calibration: sharedReference, scaling: 'proportional' })]:
                    resources.context.calibration
            };
            if (scope.parameters) {
                await collectBenchmarkNormalization(
                    calibrationScope(reference, scope.cleanup, scope.signal),
                    handles,
                    definition
                );
            }
            const retained: BenchmarkExecutionResult[] = [];
            const failure = await captureRejectedError(async function () {
                return await collectBenchmarkNormalization(
                    {
                        ...calibrationScope(reference, scope.cleanup, scope.signal),
                        benchmarkEnvironment: null,
                        async updateResult(result) {
                            retained.push(result);
                        }
                    },
                    handles,
                    definition
                );
            });
            scope.assert.equal(
                failure?.message,
                scope.parameters
                    ? 'Normalization requires a benchmark runner reference context.'
                    : 'Calibration requires a benchmark runner reference context.'
            );
            scope.assert.deepEqual(
                retained.map(function (result) {
                    return { status: result.status, samples: result.normalization?.calibrations.length };
                }),
                [
                    { status: 'incomplete', samples: scope.parameters ? 1 : 0 }
                ]
            );
            return scope.assert.collect();
        }
    })
]);
