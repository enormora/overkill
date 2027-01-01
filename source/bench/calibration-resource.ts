import { resolveBenchmarkGarbageCollection } from '../engine/benchmark-garbage-collection.ts';
import { defineResource, type ResourceDependencies } from '../packages/resources/resources.entry-point.ts';
import { canonicalIdentityJson } from '../canonical-identity.ts';
import type { CalibrationResult } from '../engine/benchmark-result.ts';
import { defaultBenchmarkLifecyclePolicy, resolveBenchmarkLifecyclePolicy } from './benchmark-lifecycle-policy.ts';
import { defaultSamplingPolicy, validateSamplingPolicy } from './sampling-policy.ts';
import { createCalibrationSampler } from './calibration-sampling.ts';
import {
    functionMeasurement,
    type FunctionCollector,
    type FunctionMeasure,
    type FunctionMeasurementSettings,
    type WithCollectors,
    type WithoutCollectors
} from './function-measurement.ts';
import type { CalibrationDefinition, CalibrationResource, CalibrationSession } from './calibration-definition.ts';
import { workloadIdentity, workload } from './workload.ts';

export function defineCalibrationResource<
    const Dependencies extends ResourceDependencies,
    Collector extends FunctionCollector
>(
    definition: CalibrationDefinition<Dependencies, FunctionMeasure<Collector>> & WithCollectors<Collector>
): CalibrationResource;
export function defineCalibrationResource<const Dependencies extends ResourceDependencies>(
    definition: CalibrationDefinition<Dependencies, FunctionMeasure<never>> & WithoutCollectors
): CalibrationResource;
export function defineCalibrationResource(
    definition: CalibrationDefinition<ResourceDependencies, never> & FunctionMeasurementSettings
): CalibrationResource {
    const policy = validateSamplingPolicy(definition.sampling ?? defaultSamplingPolicy);
    const lifecycle = resolveBenchmarkLifecyclePolicy(definition.lifecycle ?? defaultBenchmarkLifecyclePolicy);
    const referenceWorkload = workload(definition.workload.name, definition.workload.parameters);
    const measurement = functionMeasurement(definition);
    const { run } = definition;
    if (definition.version.trim().length === 0 || definition.unit.trim().length === 0) {
        throw new TypeError('Calibration requires an explicit version and unit.');
    }
    const calibration = createCalibrationSampler(Object.freeze({
        workload: workloadIdentity(referenceWorkload),
        version: definition.version,
        unit: definition.unit
    }));
    const resource = defineResource({
        name: `calibration:${canonicalIdentityJson(calibration.identity)}`,
        scope: Object.keys(definition.dependencies).length === 0 ? 'per-case' : 'shared-per-worker',
        dependencies: definition.dependencies,
        requirements: [ { kind: 'single-worker' } ],
        dispose: null,
        acquire(context): CalibrationSession {
            let pending: Promise<CalibrationResult> | null = null;
            return {
                async collect(scope) {
                    pending = pending ?? calibration.sample({
                        lifecycle: {
                            ...lifecycle,
                            garbageCollection: resolveBenchmarkGarbageCollection(
                                lifecycle.garbageCollection,
                                scope.benchmarkEnvironment?.profileGarbageCollection ?? 'off'
                            )
                        },
                        body: async function readReference(calibrationContext: never) {
                            return { reference: await run(calibrationContext) };
                        },
                        context: { dependencies: context.dependencies, attachments: context.attachments },
                        scope,
                        measurement,
                        budgets: [],
                        diagnostics: [ 'reference' ],
                        policy
                    });
                    return pending;
                }
            };
        }
    });
    return Object.freeze({
        ...resource,
        calibration: calibration.identity,
        garbageCollection: lifecycle.garbageCollection
    });
}
