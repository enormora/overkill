import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
    asyncMeasurementStrategy,
    benchmark,
    defaultSamplingPolicy,
    rawMeasurement,
    threadCpuCollector,
    workload
} from '../../../packages/bench/bench.entry-point.ts';
import { prepareCoverageSources } from '../../../run/coverage-source-selection.ts';
import { coverageSourceMap, memoryCoverageAccess } from '../../../test-support/coverage-source-memory.ts';

const scriptCount = 256;
const declarationsPerScript = 32;
const sampleCount = 8;
const projectRoot = join(process.cwd(), 'target/coverage-benchmark-project');
const subject = join(projectRoot, 'source/subject.ts');
const original = join(projectRoot, 'source/original.ts');
const generated = pathToFileURL(join(projectRoot, 'generated/container.js')).href;
const subjectCode = 'export const value: number = 42;';
const excludedCode = Array.from({ length: declarationsPerScript }, function declaration(_, index) {
    return `export const member${index}: number = ${index};`;
}).join('\n');
const excluded = Array.from({ length: scriptCount }, function script(_, index) {
    return join(projectRoot, 'unrelated', `script-${index}.ts`);
});
const files = Object.fromEntries([
    ...excluded.map(function excludedScript(file) {
        return [ file, excludedCode ];
    }),
    [ subject, subjectCode ],
    [ original, subjectCode ],
    [ join(projectRoot, 'generated/container.js'), 'export const value = 42;' ]
]);
const subjectEntry = { url: pathToFileURL(subject).href };
const generatedEntry = { url: generated };
const batches = [ {
    entries: [
        ...excluded.map(function scriptEntry(file) {
            return { url: pathToFileURL(file).href };
        }),
        subjectEntry,
        generatedEntry
    ],
    sourceMaps: { [generated]: { data: coverageSourceMap([ '../source/original.ts' ], [ subjectCode ]) } }
} ];

export const testNode = benchmark('resolves coverage sources for a scoped report', {
    kind: 'runtime',
    workloads: [ workload('scoped sources', { irrelevantScripts: scriptCount }) ],
    measurement: rawMeasurement(asyncMeasurementStrategy([ threadCpuCollector() ])),
    async measure({ sample }) {
        const access = memoryCoverageAccess(files, batches);
        const measured = await sample.measure(async function resolveSources() {
            return await prepareCoverageSources({
                projectRoot,
                rawDataDirectory: join(projectRoot, 'raw'),
                sourceScope: { mode: 'all', include: [ 'source/*.ts' ], exclude: [], excludedFiles: new Set() }
            }, access);
        });
        const { all, entryIncluded, sourceIncluded } = measured.value;
        const included = batches[0]?.entries.filter(entryIncluded);
        const cpu = measured.metrics.threadCpuTotalMicroseconds;
        if (all === null || included?.length !== 2 || !entryIncluded(subjectEntry) || !entryIncluded(generatedEntry) ||
            !sourceIncluded(subject) || !sourceIncluded(original) || cpu === undefined) {
            throw new Error('Expected only the selected source and the mapped original.');
        }
        return { cpu };
    },
    diagnosticMetrics: [],
    budgets: { 'scoped sources': { cpu: { maximum: 45_000, statistic: { kind: 'observed-maximum' } } } }
}, {
    annotations: {},
    controls: {},
    lifecycle: { garbageCollection: 'off', warmupSamples: 1, cooldown: { mode: 'off' } },
    sampling: { ...defaultSamplingPolicy, minimumSamples: sampleCount, maximumSamples: sampleCount }
});
