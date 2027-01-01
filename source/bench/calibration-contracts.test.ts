import { table, suite, test } from '@overkill-dev/test';

import { calibrationSnapshot } from '../test-support/calibration-fixture.ts';
import {
    commandBenchmark,
    availableMetric,
    unavailableMetric,
    defineCalibrationResource,
    type CalibrationResource
} from '../packages/bench/bench.entry-point.ts';
import { createCalibrationObservations, type CalibrationObservations } from './calibration-observations.ts';
import { attachCalibrationResources } from './calibration-resource-body.ts';

const provenance = { collector: 'reference', scope: 'custom', unit: 'ticks' } as const;
function referenceResource(version: string, unit: string): CalibrationResource {
    return defineCalibrationResource({
        workload: { name: 'reference', parameters: {} },
        version,
        unit,
        dependencies: {},
        run() {
            return availableMetric(200, provenance);
        }
    });
}
function observeValues(observations: CalibrationObservations, values: readonly number[]): readonly boolean[] {
    return values.map(function checkpointReading(value) {
        observations.observe({ reference: availableMetric(value, provenance) });
        return observations.checkpoint();
    });
}
const invalidObservations = [
    { name: 'missing readings', returned: {} },
    { name: 'unavailable readings', returned: { reference: unavailableMetric('offline', provenance) } },
    { name: 'different units', returned: { reference: availableMetric(200, { ...provenance, unit: 'other' }) } },
    { name: 'zero readings', returned: { reference: availableMetric(0, provenance) } },
    { name: 'negative readings', returned: { reference: availableMetric(-1, provenance) } }
];
export const testNode = suite('calibration contracts', [
    test('keeps the process measurement of commands with ratio limits', function (scope) {
        const { execution } = commandBenchmark({
            title: 'normalized process metric',
            run() {
                return { value: 100 };
            },
            budgets: { value: { maximumRatio: 2, relativeTo: referenceResource('1', 'ticks') } }
        });
        if (execution.kind !== 'body' || execution.bodyMode !== 'benchmark') {
            throw new Error('Expected benchmark execution.');
        }
        scope.assert.equal(execution.definition.measurement.mode, 'process');
        scope.assert.equal(execution.definition.normalization.value?.scaling, 'proportional');
        return scope.assert.collect();
    }),
    table({
        title: 'rejects invalid samples without retaining them',
        cases: invalidObservations,
        caseTitle(input) {
            return input.name;
        },
        test(scope) {
            const input = scope.parameters;

            const observations = createCalibrationObservations(calibrationSnapshot([ 200, 200 ]));
            scope.assert.throws(function () {
                observations.observe(input.returned);
            }, {
                message: 'Calibration must return an available, positive reading in its declared unit.'
            });
            scope.assert.deepEqual(observations.samples(), []);
            return scope.assert.collect();
        }
    }),
    test('rejects changing provenance while retaining earlier samples', function (scope) {
        const observations = createCalibrationObservations(calibrationSnapshot([ 200, 200 ]));
        observations.observe({ reference: availableMetric(200, provenance) });
        scope.assert.throws(function () {
            observations.observe({
                reference: availableMetric(200, { ...provenance, collector: 'other' })
            });
        }, { message: 'Calibration changed its metric provenance between samples.' });
        scope.assert.deepEqual(observations.samples(), [ 200 ]);
        return scope.assert.collect();
    }),
    test('retains scarce samples as non-comparable when precision is unresolved', function (scope) {
        const observations = createCalibrationObservations(calibrationSnapshot([ 100, 400 ]));
        scope.assert.deepEqual(observeValues(observations, [ 100, 400 ]), [ false, false ]);
        scope.assert.deepEqual(observations.result(), {
            kind: 'non-comparable',
            reason: 'Calibration sampling limit reached before reference precision.',
            samples: [ 100, 400 ]
        });
        return scope.assert.collect();
    }),
    test('doubles checkpoints until later samples resolve reference precision', function (scope) {
        const samples = Array.from({ length: 64 }, function referenceSample(_value, index) {
            if (index >= 24) {
                return 200;
            }
            return index % 2 === 0 ? 100 : 400;
        });
        const definition = calibrationSnapshot(samples);
        const observations = createCalibrationObservations({
            ...definition,
            sampling: { ...definition.sampling, minimumSamples: 16, relativePrecision: 0.001 }
        });
        scope.assert.deepEqual(
            observeValues(observations, samples).flatMap(function preciseCheckpoint(precise, index) {
                return precise ? index : [];
            }),
            [ 63 ]
        );
        const result = observations.result();
        if (result.kind !== 'comparable') {
            throw new Error('Expected a comparable calibration.');
        }
        scope.assert.equal(result.snapshot.checkpoint, 3);
        scope.assert.deepEqual(result.snapshot.samples, samples);
        return scope.assert.collect();
    }),
    table({
        title: 'uses absolute reference precision',
        cases: [ 149, 150 ],
        caseTitle: String,
        test(scope) {
            const tolerance = scope.parameters;

            const samples = Array.from({ length: 16 }, function (_value, index) {
                return index % 2 === 0 ? 100 : 400;
            });
            const definition = calibrationSnapshot(samples);
            const observations = createCalibrationObservations({
                ...definition,
                sampling: { ...definition.sampling, relativePrecision: 0, absolutePrecision: { reference: tolerance } }
            });
            const checkpoints = observeValues(observations, samples);
            scope.assert.equal(checkpoints.at(-1), tolerance === 150);
            scope.assert.equal(observations.result().kind, tolerance === 150 ? 'comparable' : 'non-comparable');
            return scope.assert.collect();
        }
    }),
    table({
        title: 'rejects a blank calibration',
        cases: [ [ '', 'ticks' ], [ '1', '' ] ],
        caseTitle([ version ]) {
            return version === '' ? 'version' : 'unit';
        },
        test(scope) {
            const require: typeof scope.require = scope.require;

            const [ version, unit ] = scope.parameters;

            require.defined(version);
            require.defined(unit);
            scope.assert.throws(function () {
                return referenceResource(version, unit);
            }, {
                message: 'Calibration requires an explicit version and unit.'
            });
            return scope.assert.collect();
        }
    }),
    test('rejects distinct resource definitions sharing one calibration identity', function (scope) {
        const first = referenceResource('1', 'ticks');
        const second = referenceResource('1', 'ticks');
        scope.assert.throws(function () {
            return attachCalibrationResources(function () {
                return undefined;
            }, {
                first: { calibration: first, scaling: 'proportional' },
                second: { calibration: second, scaling: 'inverse' }
            });
        }, { message: 'Reuse one calibration resource for each workload identity.' });
        return scope.assert.collect();
    })
]);
