import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { table, type TestScope, suite } from '@overkill-dev/test';
import {
    defineCompositeAssertion,
    type CompositeAssertionReturn,
    type CompositeCheckBuilder
} from '@overkill-dev/test/assert';

import { createLineReporter } from '../../packages/reporter-line/reporter-line.entry-point.ts';
import { defaultRunRequest } from '../../test-support/run-command-factory.ts';
import type { MutationMode } from '../runtime/fixtures/mutation-evidence/mutation-project.test.ts';
import { normalizeConfig, orchestrator, type PerTestResult } from '../../packages/run/run.entry-point.ts';

const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js';
const benchmarkUrl = new URL(
    `../runtime/fixtures/mutation-evidence/mutation-cost-suite.test.${extension}`,
    import.meta.url
);

async function costFixture(
    cleanup: TestScope['cleanup'],
    mode: MutationMode
): Promise<{ readonly file: string; readonly directory: string; }> {
    await mkdir('target', { recursive: true });
    const directory = await mkdtemp('target/mutation-cost-smoke-');
    cleanup(async function removeFixture() {
        await rm(directory, { recursive: true, force: true });
    });
    const file = join(directory, 'cost.bench.mjs');
    await writeFile(
        file,
        `
import { checkoutMutationCostRuntime, createMutationCostSuite } from ${JSON.stringify(benchmarkUrl.href)};
export const testNode = createMutationCostSuite(checkoutMutationCostRuntime, 2, false, [${JSON.stringify(mode)}]);
`
    );
    return { file, directory };
}

type CostMetrics = NonNullable<PerTestResult['benchmark']>['metrics'];

function costMetricChecks(
    check: CompositeCheckBuilder<'assert'>,
    reading: CostMetrics[string] | undefined
): CompositeAssertionReturn<'assert'> {
    if (reading === undefined) {
        return check.defined(reading);
    }
    return check.group([
        check.equal(reading.count, 2),
        check.true(reading.minimum !== null && reading.minimum >= 0)
    ]);
}

function freshHostMetricChecks(
    check: CompositeCheckBuilder<'assert'>,
    reading: CostMetrics[string] | undefined,
    fresh: boolean
): CompositeAssertionReturn<'assert'> {
    if (reading === undefined) {
        return check.defined(reading);
    }
    return check.group([
        check.equal(reading.count, fresh ? 2 : 0),
        check.true(fresh ? reading.minimum !== null && reading.minimum > 0 : reading.minimum === null)
    ]);
}

function hostBootstrapChecks(
    check: CompositeCheckBuilder<'assert'>,
    metrics: CostMetrics,
    mode: MutationMode
): CompositeAssertionReturn<'assert'> {
    const fresh = mode.freshState || mode.processModel === 'supervised-process';
    return check.group([
        freshHostMetricChecks(check, metrics.freshHostEntryToLifecycleMicroseconds, fresh),
        freshHostMetricChecks(check, metrics.freshHostCpuToLifecycleMicroseconds, fresh),
        freshHostMetricChecks(check, metrics.freshHostCpuThroughInvocationMicroseconds, fresh)
    ]);
}

const executionSessionPhases = [
    'initialPlanReadyMicroseconds',
    'subsequentPlanReadyMicroseconds',
    'initialExecutionMicroseconds',
    'subsequentExecutionMicroseconds',
    'initialInvocationMicroseconds',
    'subsequentInvocationMicroseconds',
    'disposalMicroseconds',
    'testHosts',
    'collections'
];
const campaignPhases = [ 'campaignMicroseconds', 'workers', 'configResolutions', 'reloadRequests', 'executedCases' ];
const mutationCostEvidence = defineCompositeAssertion({
    name: 'mutation measurements retain every cost phase and bootstrap sample',
    assert(check, result: Awaited<ReturnType<typeof orchestrator.bench.run>>, mode: MutationMode) {
        return check.group([
            check.deepEqual(result.runnerErrors, []),
            check.equal(result.summary.passed, 1),
            ...result.perTest.map(function measuredCosts(entry) {
                const { benchmark } = entry;
                if (benchmark === null) {
                    return check.defined(benchmark);
                }
                const session = entry.id.title.includes('execution-session');
                const phases = session ? executionSessionPhases : campaignPhases;
                const bootstrap = session ? [ hostBootstrapChecks(check, benchmark.metrics, mode) ] : [];
                return check.group([
                    check.partialDeepEqual(benchmark, {
                        status: 'complete',
                        samples: 2,
                        lifecycle: { warmup: { samples: 0 } }
                    }),
                    ...[ 'durationMicroseconds', 'driverStartupMilliseconds', ...phases ].map(function costPhase(name) {
                        return costMetricChecks(check, benchmark.metrics[name]);
                    }),
                    ...bootstrap
                ]);
            })
        ]);
    }
});

const measuredModes = [
    { processModel: 'in-process', freshState: false },
    { processModel: 'supervised-process', freshState: true }
] as const;
const measuredCoverage = [ 'perTest', 'off', 'none' ] as const;
const measurements = measuredModes.flatMap(function workloads(mode) {
    return measuredCoverage.map(function coverageMode(coverage) {
        return { mode, workload: `1-files-2-cases-${mode.processModel}-${String(mode.freshState)}-${coverage}` };
    });
});

export const testNode = suite(
    'mutation cost measurement completeness',
    [ table({
        title: 'records mutation work and duration across execution boundaries',
        cases: measurements,
        caseTitle({ workload }) {
            return workload;
        },
        async test({ cleanup, assert: assertContext, parameters: { mode, workload } }) {
            const { file, directory } = await costFixture(cleanup, mode);
            const config = normalizeConfig({
                profiles: {
                    costs: {
                        testFamily: 'benchmark',
                        files: { include: [ file ] },
                        timeouts: { collectionMilliseconds: 30_000, softMilliseconds: 55_000, hardMilliseconds: 60_000 }
                    }
                },
                reporters: [ createLineReporter() ],
                runtimeStateDir: join(directory, 'state')
            });
            const result = await orchestrator.bench.run(
                {
                    config,
                    cwd: process.cwd(),
                    engine: { kind: 'default' },
                    request: defaultRunRequest({
                        profile: 'costs',
                        order: 'lexical',
                        selection: { kind: 'filter', filter: { kind: 'equals', field: 'workload', value: workload } }
                    })
                },
                { timing: null }
            );
            assertContext(mutationCostEvidence, result, mode);
            return assertContext.collect();
        }
    }) ]
);
