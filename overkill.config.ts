import { availableParallelism } from 'node:os';
import { defineConfig, type ProjectFamilyProfileConfig } from '@overkill-dev/test/config';
import { family as typeTestFamily } from '@overkill-dev/type-test';
import { createBenchmarkHtmlReporter, createBriefReporter } from '@overkill-dev/test/reporters';

const concurrency = availableParallelism();
const integrationPolicy = {
    testFamily: 'integration' as const,
    execution: {
        processModel: 'worker-pool' as const,
        scheduling: 'concurrent' as const,
        maxConcurrency: 1,
        maxWorkers: concurrency,
        workDistribution: { mode: 'file' as const },
        workerLifecycle: 'reuse' as const,
        dispatchPolicy: 'dynamic-lease' as const
    },
    timeouts: { collectionMilliseconds: 120_000, softMilliseconds: 120_000, hardMilliseconds: 125_000 }
};

const runtimeDirectory = 'source/integration-tests/runtime';
const expensiveRuntimeFiles = [
    `${runtimeDirectory}/packages/type-test/adapter.test.ts`,
    `${runtimeDirectory}/runner-stryker-catalog.test.ts`,
    `${runtimeDirectory}/runner-stryker-classification.test.ts`,
    `${runtimeDirectory}/runner-stryker-dry-run.test.ts`,
    `${runtimeDirectory}/runner-stryker-persistence.test.ts`,
    `${runtimeDirectory}/runner-stryker-termination.test.ts`,
    `${runtimeDirectory}/runner-stryker-timeouts.test.ts`
] as const;
const runtimeFileSets = {
    'heavy-runtime': { include: expensiveRuntimeFiles },
    'mutation-campaigns': {
        include: [
            'source/integration-tests/mutation-campaigns/runner-mutation-accuracy.test.ts',
            'source/integration-tests/mutation-campaigns/runner-stryker-lifecycle.test.ts',
            'source/integration-tests/mutation-campaigns/runner-mutation-cost.test.ts'
        ]
    },
    'ordinary-runtime': {
        include: [ `${runtimeDirectory}/**/*.test.ts` ],
        exclude: [ `${runtimeDirectory}/fixtures/**`, ...expensiveRuntimeFiles ]
    }
} as const;

const types: ProjectFamilyProfileConfig<typeof typeTestFamily> = {
    testFamily: typeTestFamily,
    execution: { processModel: 'supervised-process', scheduling: 'concurrent', maxConcurrency: concurrency },
    timeouts: { collectionMilliseconds: 240_000, softMilliseconds: 480_000, hardMilliseconds: 730_000 },
    files: { include: [ 'source/**/*.type-test.ts' ] },
    settings: {
        projectConfigPath: './source/tsconfig.type-tests.json',
        compiler: { kind: 'package', specifier: 'typescript-beta', version: '7.1.0-beta' }
    }
};

const performanceProfile = {
    testFamily: 'benchmark',
    execution: { processModel: 'worker-pool', scheduling: 'serial', maxWorkers: 1 },
    timeouts: { collectionMilliseconds: 30_000, softMilliseconds: 540_000, hardMilliseconds: 600_000 },
    runRecords: { persist: 'always' }
} as const;

const runtimeConfig = defineConfig({
    runtimeStateDir: 'target/overkill',
    profiles: {
        performance: {
            ...performanceProfile,
            files: {
                include: [
                    'source/benchmarks/performance.bench.test.ts',
                    'source/integration-tests/runtime/fixtures/runner-planning.bench.test.ts',
                    'source/integration-tests/runtime/fixtures/runner-coverage-reporting.bench.test.ts',
                    'source/integration-tests/runtime/fixtures/mutation-evidence/mutation-cost.bench.test.ts',
                    'source/integration-tests/runtime/fixtures/mutation-evidence/mutation-startup.bench.test.ts',
                    'source/integration-tests/lint/published-author-names.bench.test.ts'
                ]
            },
            reporters: [
                createBriefReporter(),
                createBenchmarkHtmlReporter({ outputFile: 'target/performance/report.html' })
            ]
        },
        'performance-compiler-profile': {
            ...performanceProfile,
            files: { include: [ 'source/benchmarks/compiler-profile.bench.test.ts' ] }
        },
        microtests: {
            testFamily: 'microtest',
            execution: { processModel: 'supervised-process', scheduling: 'concurrent', maxConcurrency: concurrency },
            timeouts: { ...integrationPolicy.timeouts, collectionMilliseconds: 120_000 },
            files: {
                include: [ 'source/**/*.test.ts' ],
                exclude: [
                    'source/integration-tests/**',
                    'source/property-tests/**',
                    'source/benchmarks/*.bench.test.ts'
                ]
            },
            coverage: {
                sources: {
                    mode: 'all',
                    include: [ 'source/**/*.ts' ],
                    exclude: [
                        'source/**/*.test.ts',
                        'source/**/*.entry-point.ts',
                        'source/**/*.type-test.ts',
                        'source/test-support/**',
                        'source/integration-tests/**',
                        'source/eslint-plugin/**'
                    ]
                },
                outputs: [ 'lcov', 'text' ],
                outputDir: 'target/coverage',
                thresholds: { lines: 84, functions: 85, branches: 81 }
            }
        },
        runtime: {
            ...integrationPolicy,
            files: { sets: runtimeFileSets },
            execution: {
                ...integrationPolicy.execution,
                workDistribution: {
                    mode: 'group',
                    unmatched: 'reject',
                    groups: [
                        { name: 'heavy-runtime', fileSets: [ 'heavy-runtime' ], granularity: 'case' },
                        { name: 'mutation-campaigns', fileSets: [ 'mutation-campaigns' ], granularity: 'case' },
                        { name: 'ordinary-runtime', fileSets: [ 'ordinary-runtime' ], granularity: 'file' }
                    ]
                }
            }
        },
        properties: {
            testFamily: 'property',
            execution: { processModel: 'supervised-process', scheduling: 'concurrent', maxConcurrency: concurrency },
            timeouts: integrationPolicy.timeouts,
            files: { include: [ 'source/property-tests/**/*.test.ts' ] }
        },
        'native-process': {
            ...integrationPolicy,
            files: { include: [ 'source/integration-tests/native-process/**/*.test.ts' ] }
        },
        'package-smoke': {
            ...integrationPolicy,
            execution: {
                ...integrationPolicy.execution,
                workDistribution: {
                    mode: 'group',
                    unmatched: 'reject',
                    groups: [
                        {
                            name: 'engine-singleton',
                            fileSets: [ 'engine' ],
                            granularity: 'case',
                            workerLifecycle: 'fresh-worker-per-unit'
                        },
                        { name: 'package-consumers', fileSets: [ 'consumers' ], granularity: 'case' }
                    ]
                }
            },
            files: {
                sets: {
                    engine: { include: [ 'source/integration-tests/package-smoke/engine-*.test.ts' ] },
                    consumers: {
                        include: [ 'source/integration-tests/package-smoke/**/*.test.ts' ],
                        exclude: [ 'source/integration-tests/package-smoke/engine-*.test.ts' ]
                    }
                }
            }
        }
    }
});

export const config = {
    ...runtimeConfig,
    profiles: { ...runtimeConfig.profiles, types }
};
