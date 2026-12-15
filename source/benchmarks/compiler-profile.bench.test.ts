import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
    benchmark,
    defaultSamplingPolicy,
    processMeasurement,
    rawMeasurement,
    workload,
    type BenchmarkMeasureContext,
    type BenchmarkMetrics,
    type ProcessSample
} from '@overkill-dev/test/bench';
import { defineResource, withResource } from '@overkill-dev/test/resources';
import { z } from 'zod/v4';
import { cliArguments, command } from '../test-support/performance/performance-commands.ts';
import {
    preparePerformanceDirectory,
    removePerformanceDirectory,
    performanceEnvironment,
    retainCompilerProfile
} from '../test-support/performance/performance-project.ts';
import { writeConsumer, writeConsumerTemplate } from './consumer-fixture.ts';
import { performanceCases } from './performance-cases.ts';

const profileSamples = 2;
const compilerCases = performanceCases.filter(function profilesCompiler(spec) {
    return spec.workload.startsWith('recursive-find');
});

const profileParameters = z.object({ id: z.string(), kind: z.enum([ 'cpu', 'heap' ]) });
const compilerProject = defineResource({
    name: 'compilerProject',
    scope: 'per-case',
    requirements: [],
    workload(parameters) {
        return profileParameters.parse(parameters);
    },
    async acquire(context) {
        const { id } = context.workload.parameters;
        const spec = compilerCases.find(function usesWorkload(candidate) {
            return candidate.id === id;
        });
        if (spec === undefined) {
            throw new Error(`Unknown compiler workload ${id}.`);
        }
        const directory = await preparePerformanceDirectory(async function prepare(path) {
            await writeConsumer(path, spec, false);
            await writeConsumerTemplate(path, 'profile-recursive-types.mjs');
        });
        return { directory, spec };
    },
    async dispose({ directory }) {
        await removePerformanceDirectory(directory);
    }
});

const workloads = compilerCases.flatMap(function (spec) {
    return [
        workload(`${spec.scenario}-cpu`, { id: spec.id, kind: 'cpu' }),
        workload(`${spec.scenario}-heap`, { id: spec.id, kind: 'heap' })
    ];
});
const budgets = Object.fromEntries(workloads.map(function (item) {
    return [ item.name, { profilesWritten: { minimum: 1, statistic: { kind: 'observed-minimum' } } } ] as const;
}));

type CompilerContext = BenchmarkMeasureContext<z.output<typeof profileParameters>, ProcessSample>;

const measure = withResource<typeof compilerProject, CompilerContext, Promise<BenchmarkMetrics>>(
    compilerProject,
    async function captureCompilerProfile(context) {
        const { directory, spec } = context.resources.compilerProject;
        const { kind } = context.workload.parameters;
        const output = join(directory, `compiler.${kind}profile`);
        await rm(output, { force: true });
        const result = await command(context.sample, [ process.execPath, ...cliArguments(spec) ], directory, {
            ...performanceEnvironment,
            TMPDIR: directory,
            NODE_OPTIONS: `--import=${JSON.stringify(join(directory, 'profile-recursive-types.mjs'))}`,
            OVERKILL_TYPE_PROFILE: kind,
            OVERKILL_TYPE_PROFILE_PATH: output
        });
        await retainCompilerProfile(output, context.workload.name, kind);
        return { profilesWritten: 1, durationMicroseconds: result.metrics.durationMicroseconds };
    }
);

export const testNode = benchmark('recursive compiler profiles', {
    kind: 'runtime',
    workloads,
    measurement: rawMeasurement(processMeasurement({ instrumentation: 'off' })),
    measure,
    diagnosticMetrics: [ 'durationMicroseconds' ],
    budgets
}, {
    annotations: {},
    controls: {},
    sampling: { ...defaultSamplingPolicy, minimumSamples: profileSamples, maximumSamples: profileSamples },
    lifecycle: { warmupSamples: 0, cooldown: { mode: 'off' }, garbageCollection: 'off' }
});
