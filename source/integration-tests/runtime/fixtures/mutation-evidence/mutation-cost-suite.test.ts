import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineMacro } from '@overkill-dev/test';
import {
    availableMetric,
    benchmark,
    defaultSamplingPolicy,
    processMeasurement,
    rawMeasurement,
    suite,
    unavailableMetric,
    workload,
    type BenchmarkMeasureContext,
    type BenchmarkMetrics,
    type ProcessSample,
    type WorkloadParameters
} from '@overkill-dev/test/bench';
import { defineResource, withResource } from '@overkill-dev/test/resources';
import {
    mutationCostEvidenceSchema,
    mutationCostParametersSchema,
    writeCostLifecycle,
    type MutationCostEvidence,
    type MutationCostParameters
} from './mutation-cost-evidence.test.ts';
import { sourceMutationModules, writeCostProject, type MutationMode, type MutationModuleUrls } from './mutation-project.test.ts';

const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js';

type MutationCostRuntime = {
    readonly driverModule: string;
    readonly modules: MutationModuleUrls;
};

export const checkoutMutationCostRuntime: MutationCostRuntime = {
    driverModule: new URL(`./mutation-cost-evidence.test.${extension}`, import.meta.url).href,
    modules: sourceMutationModules
};

const driver = `
const { measureMutationCosts } = await import(process.argv[1]);
const [modules, parameters] = JSON.parse(process.argv[2]);
process.stdout.write('MUTATION_COST_READY\\n');
process.stdout.write(JSON.stringify(await measureMutationCosts(modules, parameters)));
`;

function defineCostProject(runtime: MutationCostRuntime) {
    return defineResource({
        name: 'mutation-cost-project',
        scope: 'per-case',
        requirements: [],
        workload(parameters: WorkloadParameters) {
            return mutationCostParametersSchema.parse(parameters);
        },
        async acquire(context): Promise<{ readonly cwd: string; readonly runtime: MutationCostRuntime; }> {
            const parameters = mutationCostParametersSchema.parse(context.workload?.parameters);
            const cwd = await realpath(await mkdtemp(join(tmpdir(), 'overkill-mutation-cost-')));
            try {
                await writeCostProject(runtime.modules, parameters, parameters.files, parameters.casesPerFile, cwd);
                if (parameters.tier === 'execution-session') {
                    await writeCostLifecycle(runtime.modules, cwd);
                }
                return { cwd, runtime };
            } catch (error: unknown) {
                await rm(cwd, { recursive: true, force: true });
                throw error;
            }
        },
        async dispose(handle) {
            await rm(handle.cwd, { recursive: true, force: true });
        }
    });
}

const commonMetrics = [ 'durationMicroseconds', 'driverStartupMilliseconds' ];
const hostInvocationCpuMetric = 'freshHostCpuThroughInvocationMicroseconds';
const compiledHostCpuLimit = 1_500_000;
const sourceHostCpuLimit = 1_700_000;

const sessionMetrics = [
    'initialPlanReadyMicroseconds',
    'subsequentPlanReadyMicroseconds',
    'initialExecutionMicroseconds',
    'subsequentExecutionMicroseconds',
    'initialInvocationMicroseconds',
    'subsequentInvocationMicroseconds',
    'freshHostEntryToLifecycleMicroseconds',
    'freshHostCpuToLifecycleMicroseconds',
    hostInvocationCpuMetric,
    'disposalMicroseconds',
    'testHosts',
    'collections'
];

function microseconds(value: number) {
    return availableMetric(value, { collector: 'mutation-validation-v1', scope: 'process', unit: 'microseconds' });
}

function count(value: number) {
    return availableMetric(value, { collector: 'mutation-validation-v1', scope: 'process', unit: 'count' });
}

function freshHostCpu(
    evidence: Extract<MutationCostEvidence, { readonly tier: 'execution-session'; }>,
    field: 'processCpuToLifecycleMicroseconds' | 'processCpuThroughInvocationMicroseconds'
) {
    const provenance = { collector: 'node-process-cpu', scope: 'process', unit: 'microseconds' } as const;
    return evidence.environmentLifetime === 'fresh'
        ? availableMetric(Math.max(...evidence.observations.map(function observedHost(observation) {
            return observation[field];
        })), provenance)
        : unavailableMetric('No fresh invocation host was created.', provenance);
}

function phaseMetrics(evidence: MutationCostEvidence, enforceHostCpu: boolean): BenchmarkMetrics {
    if (evidence.tier === 'campaign') {
        return {
            campaignMicroseconds: microseconds(evidence.campaignMicroseconds),
            workers: count(evidence.workers),
            configResolutions: count(evidence.configResolutions),
            reloadRequests: count(evidence.reloadRequests),
            executedCases: count(evidence.executedCases)
        };
    }
    const [ initial, ...subsequent ] = evidence.observations;
    if (initial === undefined) {
        throw new Error('Missing initial invocation');
    }
    const mean = (
        key:
            | 'planReadyMicroseconds'
            | 'executionMicroseconds'
            | 'invocationMicroseconds'
            | 'processEntryToLifecycleMicroseconds'
    ) => subsequent.reduce((sum, observation) => sum + observation[key], 0) / subsequent.length;
    return {
        initialPlanReadyMicroseconds: microseconds(initial.planReadyMicroseconds),
        subsequentPlanReadyMicroseconds: microseconds(mean('planReadyMicroseconds')),
        initialExecutionMicroseconds: microseconds(initial.executionMicroseconds),
        subsequentExecutionMicroseconds: microseconds(mean('executionMicroseconds')),
        initialInvocationMicroseconds: microseconds(initial.invocationMicroseconds),
        subsequentInvocationMicroseconds: microseconds(mean('invocationMicroseconds')),
        disposalMicroseconds: microseconds(evidence.disposalMicroseconds),
        testHosts: count(new Set(evidence.observations.map(observation => observation.processId)).size),
        collections: count(new Set(evidence.observations.map(observation => observation.graphIdentity)).size),
        freshHostCpuToLifecycleMicroseconds: freshHostCpu(evidence, 'processCpuToLifecycleMicroseconds'),
        ...!enforceHostCpu || evidence.environmentLifetime === 'fresh' ? {
            [hostInvocationCpuMetric]: freshHostCpu(evidence, 'processCpuThroughInvocationMicroseconds')
        } : {},
        freshHostEntryToLifecycleMicroseconds: evidence.environmentLifetime === 'fresh'
            ? microseconds(mean('processEntryToLifecycleMicroseconds'))
            : unavailableMetric('No fresh invocation host was created.', {
                collector: 'mutation-validation-v1',
                scope: 'process',
                unit: 'microseconds'
            })
    };
}

type Context = BenchmarkMeasureContext<MutationCostParameters, ProcessSample>;

function measureCostWith(project: ReturnType<typeof defineCostProject>, enforceHostCpu: boolean) {
    return withResource<typeof project, Context, BenchmarkMetrics>(project, async function measureCost(context) {
        const parameters = mutationCostParametersSchema.parse(context.workload.parameters);
        const { cwd, runtime } = context.resources['mutation-cost-project'];
        const run = await context.sample.process({
            command: [
                process.execPath, '--disable-warning=PERM0004',
                '--input-type=module',
                '--eval',
                driver,
                runtime.driverModule,
                JSON.stringify([ runtime.modules, parameters ])
            ],
            cwd,
            env: null,
            io: { kind: 'pipes' },
            completion: {
                kind: 'exit',
                readiness: { stream: 'stdout', text: 'MUTATION_COST_READY\n' },
                steps: [],
                expectedExitCodes: [ 0 ]
            }
        });
        const output = run.value.output;
        if (output.kind !== 'pipes' || output.stdout.truncated || output.stderr.bytes !== 0) {
            throw new Error('Missing, truncated, or failed mutation cost evidence');
        }
        const marker = 'MUTATION_COST_READY\n';
        if (!output.stdout.text.startsWith(marker)) {
            throw new Error('Missing cost driver readiness');
        }
        const evidence = mutationCostEvidenceSchema.parse(JSON.parse(output.stdout.text.slice(marker.length)));
        if (evidence.tier !== parameters.tier) {
            throw new Error('Cost driver returned another measurement tier');
        }
        return {
            completedInvocations: evidence.completedInvocations,
            durationMicroseconds: run.metrics.durationMicroseconds,
            driverStartupMilliseconds: run.metrics.startupMilliseconds,
            ...phaseMetrics(evidence, enforceHostCpu)
        };
    });
}

export const createMutationCostSuite = defineMacro(
    (runtime: MutationCostRuntime, samples: number, includeLarge: boolean, modes: readonly MutationMode[]) => {
        const project = defineCostProject(runtime);
        const sizes = includeLarge ?
            [ { name: 'small', files: 1, casesPerFile: 2 }, { name: 'large', files: 3, casesPerFile: 4 } ]
            : [ { name: 'small', files: 1, casesPerFile: 2 } ];
        const parameters = sizes.flatMap((size) =>
            modes.flatMap((mode) => [
                ...([ 'perTest', 'off' ] as const).flatMap((coverage) => {
                    const comparison = size.files > 1 && coverage === 'off' &&
                        mode.processModel === 'in-process' && mode.freshState;
                    return (comparison ? [ false, true ] : [ false ]).map(workerReplacement =>
                        mutationCostParametersSchema.parse({
                            ...mode, files: size.files, casesPerFile: size.casesPerFile, tier: 'campaign',
                            coverage, mutants: size.files, workerReplacement
                        })
                    );
                }),
                mutationCostParametersSchema.parse({
                    ...mode,
                    files: size.files,
                    casesPerFile: size.casesPerFile,
                    tier: 'execution-session',
                    coverage: 'none'
                })
            ])
        );
        const build = runtime.driverModule.endsWith('.ts') ? 'source' : 'compiled';
        const caseGroups = sizes.flatMap(function fileCounts(size) {
            return ([ 'campaign', 'execution-session' ] as const).flatMap(function tiers(tier) {
                if (size.name === 'small') {
                    return [ { title: tier, tier, files: size.files, sampleCount: samples } ];
                }
                const batches = samples >= 4 ? [ 2, samples - 2 ] : [ samples ];
                return batches.map(function observations(sampleCount, index) {
                    return { title: `${tier} multi-file batch ${index + 1}`, tier, files: size.files, sampleCount };
                });
            });
        });
        return suite(
            `mutation costs: ${build} checkout, raw measurements`,
            caseGroups.map(({ title, tier, files, sampleCount }) => {
                const tierParameters = parameters.filter(parameters => parameters.tier === tier && parameters.files === files);
                const enforceHostCpu = includeLarge && tier === 'execution-session' && files === 1;
                const sessionDiagnostics = enforceHostCpu
                    ? sessionMetrics.filter(metric => metric !== hostInvocationCpuMetric)
                    : sessionMetrics;
                const workloads = tierParameters.map((parameters) =>
                    workload(
                        `${parameters.files}-files-${parameters.casesPerFile}-cases-${parameters.processModel}-${
                            String(parameters.freshState)
                        }-${parameters.coverage}${parameters.tier === 'campaign' && parameters.workerReplacement
                            ? '-replace-worker' : ''}`,
                        parameters
                    )
                );
                return benchmark(title, {
                    kind: 'runtime',
                    workloads,
                    measurement: rawMeasurement(processMeasurement({ instrumentation: 'node' })),
                    measure: measureCostWith(project, enforceHostCpu),
                    diagnosticMetrics: [
                        ...commonMetrics,
                        ...(tier === 'campaign'
                            ? [ 'campaignMicroseconds', 'workers', 'configResolutions', 'reloadRequests', 'executedCases' ]
                            : sessionDiagnostics)
                    ],
                    budgets: Object.fromEntries(workloads
                        .map((workload, index) => {
                            const parameter = tierParameters[index];
                            if (parameter === undefined) {
                                throw new Error('Expected mutation workload parameters.');
                            }
                            const expected = parameter.tier === 'campaign' ? parameter.mutants : 2;
                            const fresh = parameter.processModel === 'supervised-process' || parameter.freshState;
                            const hostCpuLimit = build === 'source'
                                ? sourceHostCpuLimit
                                : compiledHostCpuLimit;
                            return [ workload.name, {
                                completedInvocations: [
                                    { minimum: expected, statistic: { kind: 'observed-minimum' as const } },
                                    { maximum: expected, statistic: { kind: 'observed-maximum' as const } }
                                ],
                                ...enforceHostCpu && fresh ? {
                                    [hostInvocationCpuMetric]: { maximum: hostCpuLimit, statistic: { kind: 'observed-maximum' as const } }
                                } : {}
                            } ];
                        }))
                }, {
                    annotations: {},
                    controls: includeLarge ? { timeoutMilliseconds: 360_000 } : {},
                    sampling: { ...defaultSamplingPolicy, minimumSamples: sampleCount, maximumSamples: sampleCount },
                    lifecycle: { warmupSamples: 0, garbageCollection: 'off', cooldown: { mode: 'off' } }
                });
            })
        );
    }
);
