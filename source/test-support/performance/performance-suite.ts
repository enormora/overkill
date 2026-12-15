import { readFile } from 'node:fs/promises';
import {
    benchmark,
    calibratedMeasurement,
    cpuCalibration,
    defaultSamplingPolicy,
    moduleMeasurement,
    processMeasurement,
    suite,
    workload,
    type BenchmarkMeasureContext,
    type BenchmarkMetrics,
    type BenchmarkOptions,
    type MetricBudget,
    type ModuleMeasurementStrategy,
    type ProcessMeasurementStrategy,
    type ProcessSample
} from '@overkill-dev/test/bench';
import type { TestCase } from '@overkill-dev/test';
import { withResource } from '@overkill-dev/test/resources';
import { performanceCases, type PerformanceCase } from '../../benchmarks/performance-cases.ts';
import { readReference, referenceSampleCount } from '../../benchmarks/performance-evidence.ts';
import {
    checkoutCli,
    checkoutTestModule,
    definePerformanceProject,
    performanceEnvironment as environment,
    startupProject
} from './performance-project.ts';
import { cliNodeArguments, command, commandOutput } from './performance-commands.ts';
import {
    executionMeasurement,
    recursiveTypeMeasurement,
    terminalMeasurement,
    type ScenarioMeasurement
} from './performance-measurements.ts';

const referenceUrl = new URL('../../benchmarks/baselines/shared.json', import.meta.url);
const reference = JSON.parse(await readFile(referenceUrl, 'utf8')) as unknown;
const baseline = readReference(reference);
const commandMeasurement = processMeasurement({ instrumentation: 'off' });
const cpuTimingRule = { calibration: cpuCalibration(), scaling: 'proportional' } as const;
type BenchmarkMode = 'compare' | 'reference' | 'tstyche';
const median = { kind: 'quantile', probability: 0.5 } as const;
const observedMaximum = { kind: 'observed-maximum' } as const;
const sampling = {
    ...defaultSamplingPolicy,
    minimumSamples: 20,
    maximumSamples: 20,
    relativePrecision: 0.25,
    absolutePrecision: { retainedHeapBytes: 65_536 }
};
const options: BenchmarkOptions = {
    annotations: {},
    controls: {},
    sampling,
    lifecycle: { warmupSamples: 1, cooldown: { mode: 'off' }, garbageCollection: 'off' }
};

function benchmarkOptions(mode: BenchmarkMode): BenchmarkOptions {
    return mode === 'reference'
        ? {
            ...options,
            sampling: { ...sampling, minimumSamples: referenceSampleCount, maximumSamples: referenceSampleCount }
        }
        : options;
}

function budgets(id: string, metrics: readonly string[], mode: BenchmarkMode): Readonly<Record<string, MetricBudget>> {
    return Object.fromEntries(metrics.map(function (metric) {
        const maximum = mode === 'compare' ? baseline[id]?.[metric] : Number.MAX_SAFE_INTEGER;
        if (maximum === undefined) {
            throw new Error(`Missing reference threshold for ${id}/${metric}`);
        }
        return [ metric, { maximum, statistic: mode === 'compare' ? median : observedMaximum } ];
    }));
}

type ProcessContext = BenchmarkMeasureContext<{ readonly id: string; }, ProcessSample>;
function calibrateTimings<const Strategy extends ModuleMeasurementStrategy | ProcessMeasurementStrategy>(
    strategy: Strategy,
    metrics: readonly string[]
): Strategy {
    const timings = metrics.filter(function (name) {
        return /(?:Micro|Milli)seconds$/u.test(name);
    });
    return timings.length === 0
        ? strategy
        : calibratedMeasurement(
            strategy,
            Object.fromEntries(timings.map(function (name) {
                return [ name, cpuTimingRule ];
            }))
        );
}

function measureWorkloads(
    cases: readonly PerformanceCase[],
    measurement: ScenarioMeasurement,
    mode: BenchmarkMode
): TestCase {
    const { strategy, metrics, diagnosticMetrics, measureCase } = measurement;
    const first = cases[0];
    if (first === undefined) {
        throw new Error('Expected a performance workload.');
    }
    const project = definePerformanceProject(cases, mode === 'tstyche');
    const measure = withResource<typeof project, ProcessContext, Promise<BenchmarkMetrics>>(
        project,
        async function measureProject(context) {
            return await measureCase(context, context.resources.performanceProject);
        }
    );
    return benchmark([ first.family, first.route, first.scenario ].join('-'), {
        kind: 'runtime',
        workloads: cases.map(function (spec) {
            return workload(spec.shape, {
                id: spec.id,
                files: spec.files,
                suitesPerFile: spec.suitesPerFile,
                casesPerSuite: spec.casesPerSuite
            });
        }),
        measurement: calibrateTimings(strategy, [ ...metrics, ...diagnosticMetrics ]),
        measure,
        diagnosticMetrics,
        budgets: Object.fromEntries(cases.map(function (spec) {
            return [ spec.shape, budgets(spec.id, metrics, mode) ];
        }))
    }, benchmarkOptions(mode));
}

function executionCase(cases: readonly PerformanceCase[], mode: BenchmarkMode): TestCase {
    const scenario = cases[0]?.workload;
    if (scenario === undefined) {
        throw new Error('Expected a performance case.');
    }
    if (scenario.startsWith('recursive-find')) {
        return measureWorkloads(cases, recursiveTypeMeasurement(mode === 'tstyche'), mode);
    }
    if (scenario.endsWith('-pty')) {
        return measureWorkloads(cases, terminalMeasurement, mode);
    }
    return measureWorkloads(cases, executionMeasurement(scenario), mode);
}

function startupNodes(mode: BenchmarkMode): readonly TestCase[] {
    return [
        benchmark('root-import', {
            kind: 'startup',
            workloads: [ workload('root-import', { entry: 'test' }) ],
            measurement: calibrateTimings(moduleMeasurement(), [
                'durationMicroseconds',
                'processStartupMilliseconds'
            ]),
            async measure({ sample }) {
                const { metrics } = await sample.importModule({
                    url: checkoutTestModule,
                    cwd: process.cwd(),
                    env: environment,
                    nodeArguments: []
                });
                return {
                    durationMicroseconds: metrics.durationMicroseconds,
                    processStartupMilliseconds: metrics.processStartupMilliseconds
                };
            },
            diagnosticMetrics: [ 'processStartupMilliseconds' ],
            budgets: { 'root-import': budgets('root-import', [ 'durationMicroseconds' ], mode) }
        }, benchmarkOptions(mode)),
        benchmark('microtest-cli-startup', {
            kind: 'startup',
            workloads: [ workload('microtest-cli-startup', { cases: 1 }) ],
            measurement: commandMeasurement,
            measure: withResource<
                typeof startupProject,
                BenchmarkMeasureContext<{ readonly cases: number; }, ProcessSample>,
                Promise<BenchmarkMetrics>
            >(
                startupProject,
                async function measureStartup({ sample, resources }) {
                    const result = await command(
                        sample,
                        [
                            process.execPath,
                            ...cliNodeArguments,
                            checkoutCli,
                            'run',
                            '--config',
                            'overkill.config.mjs',
                            '--seed',
                            '42',
                            '--order',
                            'lexical'
                        ],
                        resources.startupProject,
                        environment
                    );
                    const output = commandOutput(result, 0);
                    if (!output.stdout.text.includes('Run passed · 1 passed ·')) {
                        throw new Error(`Expected one passing microtest: ${output.stdout.text}\n${output.stderr.text}`);
                    }
                    return {
                        durationMicroseconds: result.metrics.durationMicroseconds,
                        firstOutputMilliseconds: result.metrics.firstOutputMilliseconds
                    };
                }
            ),
            diagnosticMetrics: [ 'firstOutputMilliseconds' ],
            budgets: { 'microtest-cli-startup': budgets('microtest-cli-startup', [ 'durationMicroseconds' ], mode) }
        }, benchmarkOptions(mode))
    ];
}

export function createPerformanceSuite(mode: BenchmarkMode): ReturnType<typeof suite> {
    const cases = performanceCases.filter(function (spec) {
        return mode !== 'tstyche' || spec.workload.startsWith('recursive-find');
    });
    const scenarios = Map.groupBy(cases, function (spec) {
        return JSON.stringify([ spec.family, spec.route, spec.scenario ]);
    });
    return suite('Overkill performance', [
        ...mode === 'tstyche' ? [] : startupNodes(mode),
        ...Array.from(scenarios.values(), function (group) {
            return executionCase(group, mode);
        })
    ]);
}
