import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
    asyncMeasurementStrategy,
    benchmark,
    defaultSamplingPolicy,
    rawMeasurement,
    threadCpuCollector,
    workload
} from '@overkill-dev/test/bench';
import { prepareCoverageSources, type CoverageSourceAccess } from '../run/coverage-source-selection.ts';
import { coverageSourceMap, memoryCoverageAccess } from '../test-support/coverage-source-memory.ts';

const scriptCount = 256;
const declarationsPerScript = 32;
const sampleCount = 8;
const coverageMeasurement = rawMeasurement(asyncMeasurementStrategy([ threadCpuCollector() ]));
const projectRoot = join(process.cwd(), 'target/coverage-benchmark-project');
const subject = join(projectRoot, 'source/subject.ts');
const original = join(projectRoot, 'source/original.ts');
const generated = pathToFileURL(join(projectRoot, 'generated/container.js')).href;
const subjectCode = 'export const value: number = 42;';
const excludedCode = Array
    .from({ length: declarationsPerScript }, function declaration(_declaration, index) {
        return `export const member${index}: number = ${index};`;
    })
    .join('\n');
const excluded = Array.from({ length: scriptCount }, function script(_script, index) {
    return join(projectRoot, 'unrelated', `script-${index}.ts`);
});
const files = Object.fromEntries([
    ...excluded.map(function excludedScript(file) {
        return [ file, excludedCode ] as const;
    }),
    [ subject, subjectCode ],
    [ original, subjectCode ],
    [ join(projectRoot, 'generated/container.js'), 'export const value = 42;' ]
]);
const subjectEntry = { url: pathToFileURL(subject).href };
const generatedEntry = { url: generated };
const coverageBatch = {
    entries: [
        ...excluded.map(function scriptEntry(file) {
            return { url: pathToFileURL(file).href };
        }),
        subjectEntry,
        generatedEntry
    ],
    sourceMaps: { [generated]: { data: coverageSourceMap([ '../source/original.ts' ], [ subjectCode ]) } }
};

type CoverageSources = Awaited<ReturnType<typeof prepareCoverageSources>>;

async function resolveSources(access: CoverageSourceAccess): Promise<CoverageSources> {
    return await prepareCoverageSources({
        projectRoot,
        rawDataDirectory: join(projectRoot, 'raw'),
        sourceScope: { mode: 'all', include: [ 'source/*.ts' ], exclude: [], excludedFiles: new Set() }
    }, access);
}

function verifySources(sources: CoverageSources): void {
    const { all, entryIncluded, sourceIncluded } = sources;
    const included = coverageBatch.entries.filter(entryIncluded);
    if (all === null || included.length !== 2 || ![ subjectEntry, generatedEntry ].every(entryIncluded)) {
        throw new Error('Expected only the selected source and generated entry.');
    }
    if (!sourceIncluded(subject) || !sourceIncluded(original)) {
        throw new Error('Expected the selected source and its mapped original.');
    }
}

export const testNode = benchmark('resolves coverage sources for a scoped report', {
    kind: 'runtime',
    workloads: [ workload('scoped sources', { irrelevantScripts: scriptCount }) ],
    measurement: coverageMeasurement,
    async measure({ sample }) {
        const access = memoryCoverageAccess(files, [ coverageBatch ]);
        const measured = await sample.measure(resolveSources.bind(null, access));
        verifySources(measured.value);
        const cpu = measured.metrics.threadCpuTotalMicroseconds;
        if (cpu === undefined) {
            throw new Error('Expected a thread CPU reading.');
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
