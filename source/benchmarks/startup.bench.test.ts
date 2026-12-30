import {
    benchmark,
    moduleMeasurement,
    processMeasurement,
    suite,
    workload,
    type BenchmarkMeasureContext,
    type BenchmarkMetrics,
    type ProcessSample
} from '@overkill-dev/test/bench';
import { withResource } from '@overkill-dev/test/resources';
import {
    checkoutCli,
    checkoutTestModule,
    performanceEnvironment as environment,
    startupProject
} from '../test-support/performance/performance-project.ts';
import { cliNodeArguments, command, commandOutput } from '../test-support/performance/performance-commands.ts';
import {
    calibrateTimings,
    performanceBudgets,
    performanceOptions
} from '../test-support/performance/performance-policy.ts';

const rootImport = benchmark('root-import', {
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
    budgets: {
        'root-import': performanceBudgets(
            { id: 'root-import', limits: { durationMicroseconds: 12 } },
            [ 'durationMicroseconds' ]
        )
    }
}, performanceOptions);

const cliStartup = benchmark('microtest-cli-startup', {
    kind: 'startup',
    workloads: [ workload('microtest-cli-startup', { cases: 1 }) ],
    measurement: processMeasurement({ instrumentation: 'off' }),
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
    budgets: {
        'microtest-cli-startup': performanceBudgets(
            { id: 'microtest-cli-startup', limits: { durationMicroseconds: 35 } },
            [ 'durationMicroseconds' ]
        )
    }
}, performanceOptions);

export const testNode = suite('Startup performance', [ rootImport, cliStartup ]);
