import { isBodyReference } from '../test-backbone/test-body.ts';
import { createBenchmarkTestCase, type TestCase } from '../packages/engine/engine.entry-point.ts';
import { definitionLocationsForAuthoringCall } from '../packages/test/authoring-source-locations.ts';
import { attachCalibrationResources, attachCalibrationExecution } from './calibration-resource-body.ts';
import { resolveBenchmarkDefinition } from './benchmark-definition-resolution.ts';
import { benchmarkResourceEnvelope } from './benchmark-resource-envelope.ts';
import {
    specifyBenchmark,
    type AuthoredBenchmark,
    type BenchmarkExecutionDefaults
} from './benchmark-specification.ts';
import { workloadIdentity } from './workload.ts';

export function authorBenchmark(definition: AuthoredBenchmark, defaults: BenchmarkExecutionDefaults): TestCase {
    if (typeof definition.run !== 'function' && !isBodyReference(definition.run)) {
        throw new TypeError('Benchmark requires a run function.');
    }
    const resolved = resolveBenchmarkDefinition(specifyBenchmark(definition, defaults));
    const locations = definitionLocationsForAuthoringCall();
    const resourceBody = attachCalibrationResources(definition.run, resolved.normalization);
    const body = benchmarkResourceEnvelope(resourceBody, resolved, locations);
    attachCalibrationExecution(body, resolved, locations);
    return createBenchmarkTestCase({
        resourceBody,
        definition: resolved.summary,
        annotations: definition.annotations ?? {},
        body,
        controls: definition.controls ?? {},
        definitionLocations: locations,
        title: definition.title,
        workloads: resolved.summary.workloads.map(workloadIdentity)
    });
}
