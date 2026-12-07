import { createCaseId, createDefaultWorkId } from '../../../engine/identity.ts';
import {
    benchmark,
    defaultSamplingPolicy,
    measurementStrategy,
    rawMeasurement,
    threadCpuCollector,
    workload
} from '../../../packages/bench/bench.entry-point.ts';
import { workResourceConstraints } from '../../../run/work-unit-resource-constraints.ts';
import { createConstrainedPlan } from '../../../test-support/worker-pool-placement.ts';

const fileCount = 256;
const casesPerFile = 8;
const addedWeight = 2;
const sampleCount = 8;

function createPlanningWorkload() {
    const seed = createConstrainedPlan([ { kind: 'capacity-weight', weight: addedWeight } ]);
    const weighted = seed.files[0]?.cases[0];
    const ordinary = seed.files[1]?.cases[0];
    if (weighted === undefined || ordinary === undefined) {
        throw new Error('Expected weighted and ordinary planning cases.');
    }
    const entries = Array.from({ length: fileCount }, function planFile(_, fileIndex) {
        const file = `fixture-${fileIndex}.test.ts`;
        const cases = Array.from({ length: casesPerFile }, function planCase(_, caseIndex) {
            const title = `case ${caseIndex}`;
            const testCase = caseIndex === 0 ? weighted : ordinary;
            const workId = createDefaultWorkId(createCaseId(file, [], title, null));
            return { ...testCase, suitePath: [], params: null, title, workId };
        });
        return { file, cases };
    });
    const plan = { ...seed, defined: fileCount * casesPerFile, files: entries };
    const units = entries.flatMap(function caseUnits(entry) {
        return entry.cases.map(function workUnit(testCase) {
            return [ testCase.workId ];
        });
    });
    return { plan, units };
}

const collected = createPlanningWorkload();
const expectedWeight = fileCount * (casesPerFile + addedWeight);

export const testNode = benchmark('resolves resource constraints for a cold integration plan', {
    kind: 'runtime',
    workloads: [ workload('integration plan', { files: fileCount, casesPerFile }) ],
    measurement: rawMeasurement(measurementStrategy([ threadCpuCollector() ])),
    measure({ sample }) {
        const plan = { ...collected.plan };
        const measured = sample.measure(function resolveResources() {
            return collected.units.reduce(function resolveWork(total, work) {
                return total + workResourceConstraints(work, plan).capacityWeight;
            }, 0);
        });
        const cpu = measured.metrics.threadCpuTotalMicroseconds;
        if (measured.value !== expectedWeight || cpu === undefined) {
            throw new Error('Expected every planned constraint and its thread CPU reading.');
        }
        return { cpu };
    },
    diagnosticMetrics: [],
    budgets: { 'integration plan': { cpu: { maximum: 50_000, statistic: { kind: 'observed-maximum' } } } }
}, {
    annotations: {},
    controls: {},
    lifecycle: { garbageCollection: 'off', warmupSamples: 1, cooldown: { mode: 'off' } },
    sampling: { ...defaultSamplingPolicy, minimumSamples: sampleCount, maximumSamples: sampleCount }
});
