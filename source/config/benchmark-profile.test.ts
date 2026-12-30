import { type TestScope, suite, test } from '@overkill-dev/test';

import { defaultFailureArtifactPolicy } from '../engine/failure-artifact-policy.ts';

import { createSingleConfigModuleLoader, configFixtureCwd } from '../test-support/run-config-module-loader.ts';
import { ConfigError, defineConfig, normalizeConfig, type ProfileConfig } from '../packages/run/config.entry-point.ts';
import { benchmarkHostPolicySchema } from './benchmark-host.ts';
import { validateBenchmarkExecution } from './benchmark-execution.ts';

const benchmarkPolicy = {
    failureArtifacts: defaultFailureArtifactPolicy,
    garbageCollection: 'off',
    host: benchmarkHostPolicySchema.parse({}),
    baselines: { adapters: [], directory: 'test-baselines' },
    attachments: {
        maxInlineBytes: 1_048_576,
        maxArtifactBytes: 10_485_760,
        maxScopeBytes: 10_485_760,
        maxScopeAttachments: 100,
        maxTranscriptBodyBytes: 16_384
    },
    execution: {
        processModel: 'worker-pool',
        scheduling: 'serial',
        maxConcurrency: 1,
        maxWorkers: null,
        assignmentPolicy: 'case-count-balanced',
        dispatchPolicy: 'dynamic-lease',
        hedging: { mode: 'off' },
        hostProcess: { kind: 'direct' },
        workDistribution: { mode: 'file' },
        workerLifecycle: 'reuse'
    },
    reporters: null,
    processUsage: {
        measure: false,
        samplingIntervalMilliseconds: 100,
        budgets: {
            activeResourceCount: null,
            javaScriptEngineHeapBytes: null,
            residentSetBytes: null,
            residentSetGrowthBytesPerSecond: null
        }
    },
    runRecords: { persist: 'on-demand' },
    timings: { collection: 'summary' },
    timeouts: { collectionMilliseconds: 5000, hardMilliseconds: 60_000, softMilliseconds: 40_000 }
} as const;

const benchmarkFiles = { include: [ 'source/startup.bench.ts' ] } as const;
const workGroup = {
    caseWeight: 1,
    name: 'startup',
    fileSets: [ 'startup' ],
    granularity: 'case',
    order: 'plan',
    scheduling: 'serial',
    workerLifecycle: 'reuse'
} as const;
const invalidExecutions: readonly { readonly execution: ProfileConfig['execution']; readonly message: string; }[] = [
    {
        execution: { ...benchmarkPolicy.execution, scheduling: 'concurrent' },
        message: 'Benchmark execution requires serial scheduling and maxConcurrency 1.'
    },
    {
        execution: { ...benchmarkPolicy.execution, maxConcurrency: 2 },
        message: 'Benchmark execution requires serial scheduling and maxConcurrency 1.'
    },
    {
        execution: { processModel: 'in-process', scheduling: 'serial', maxConcurrency: 1 },
        message: 'Benchmark execution requires supervised-process or worker-pool.'
    },
    {
        execution: {
            ...benchmarkPolicy.execution,
            hedging: { mode: 'on', durationMultiplier: 2, minimumDelayMilliseconds: 1 }
        },
        message: 'Benchmark execution does not support hedging.'
    },
    {
        execution: {
            ...benchmarkPolicy.execution,
            workDistribution: {
                mode: 'group',
                unmatched: 'file',
                groups: [ { ...workGroup, scheduling: 'concurrent' } ]
            }
        },
        message: 'Benchmark work groups do not support concurrent scheduling.'
    }
];

export const testNode = suite('benchmark profile configuration', [
    test('rejects normalized execution policies that invalidate benchmark isolation', function (scope) {
        for (const { execution, message } of invalidExecutions) {
            scope.assert.throws(function validateIncompatibleBenchmark() {
                validateBenchmarkExecution(execution);
            }, { message });
        }
        return scope.assert.collect();
    }),
    test('accepts a longer timeout for process benchmark sampling', function (scope: TestScope) {
        const timeouts = { collectionMilliseconds: 5000, softMilliseconds: 480_000, hardMilliseconds: 600_000 };
        const config = normalizeConfig({
            profiles: { startup: { testFamily: 'benchmark', files: benchmarkFiles, timeouts } }
        });
        const profile = config.profiles.startup;
        scope.require.defined(profile);
        scope.assert.deepEqual(profile.timeouts, timeouts);
        return scope.assert.collect();
    }),
    test('accepts normalized serial work groups', function (scope: TestScope) {
        const profile = normalizeConfig({
            profiles: {
                startup: {
                    testFamily: 'benchmark',
                    files: { sets: { startup: benchmarkFiles } },
                    execution: {
                        processModel: 'worker-pool',
                        workDistribution: {
                            mode: 'group',
                            unmatched: 'file',
                            groups: [ workGroup ]
                        }
                    }
                }
            }
        })
            .profiles
            .startup;
        scope.require.defined(profile);
        if (profile.execution.processModel !== 'worker-pool') {
            throw new Error('Expected a worker-pool benchmark.');
        }
        scope.assert.deepEqual(profile.execution.workDistribution, {
            mode: 'group',
            unmatched: 'file',
            groups: [ workGroup ]
        });
        return scope.assert.collect();
    }),
    test('validates GC policy only on benchmark profiles', function (scope: TestScope) {
        const profile = normalizeConfig({
            profiles: {
                bench: { testFamily: 'benchmark', files: benchmarkFiles, garbageCollection: 'after-sample' }
            }
        })
            .profiles
            .bench;
        scope.require.defined(profile);
        if (profile.testFamily !== 'benchmark') {
            throw new Error('Expected benchmark profile.');
        }
        scope.assert.equal(profile.garbageCollection, 'after-sample');
        return scope.assert.collect();
    }),
    test(
        'normalizes mixed families and multiple benchmark profiles without changing authored policy',
        function (scope: TestScope) {
            const authored = {
                profiles: {
                    unit: { testFamily: 'microtest' },
                    service: { testFamily: 'integration', files: { include: [ 'source/service.test.ts' ] } },
                    startup: { testFamily: 'benchmark', files: benchmarkFiles },
                    benchmark: { testFamily: 'benchmark', files: { sets: { cold: benchmarkFiles } } }
                }
            } as const;
            const normalized = normalizeConfig(defineConfig(authored));

            scope.require.defined(normalized.profiles.startup);
            scope.require.defined(normalized.profiles.benchmark);
            scope.assert.deepEqual(
                normalized.profiles.startup,
                {
                    ...benchmarkPolicy,
                    testFamily: 'benchmark',
                    files: { include: [ 'source/startup.bench.ts' ], exclude: [] }
                } as const
            );
            scope.assert.deepEqual(
                normalized.profiles.benchmark,
                {
                    ...benchmarkPolicy,
                    testFamily: 'benchmark',
                    files: { sets: { cold: { include: [ 'source/startup.bench.ts' ], exclude: [] } } }
                } as const
            );
            scope.assert.deepEqual({
                unit: normalized.profiles.unit?.testFamily,
                service: normalized.profiles.service?.testFamily,
                microtest: normalized.profiles.microtest?.testFamily
            }, { unit: 'microtest', service: 'integration', microtest: 'microtest' } as const);
            scope.assert.deepEqual(
                { reporters: normalized.reporters, hasConfigPath: Object.hasOwn(normalized, 'configPath') },
                { reporters: null, hasConfigPath: false }
            );
            scope.assert.deepEqual(
                authored.profiles.startup.files,
                { include: [ 'source/startup.bench.ts' ] } as const
            );
            return scope.assert.collect();
        }
    ),
    test('loads benchmark profiles from both supported project module formats', async function (scope: TestScope) {
        for (const name of [ 'overkill.config.ts', 'overkill.config.js' ]) {
            const load = createSingleConfigModuleLoader(name, {
                config: defineConfig({ profiles: { startup: { testFamily: 'benchmark', files: benchmarkFiles } } })
            });
            const loaded = await load({ configPath: null, cwd: configFixtureCwd });
            scope.require.defined(loaded.profiles.startup);
            scope.assert.deepEqual(
                loaded.profiles.startup,
                {
                    ...benchmarkPolicy,
                    testFamily: 'benchmark',
                    files: { include: [ 'source/startup.bench.ts' ], exclude: [] }
                } as const
            );
            scope.assert.equal(loaded.profiles.microtest?.testFamily, 'microtest');
        }
        return scope.assert.collect();
    }),
    test('rejects resourceUsage in every profile family', async function (scope) {
        for (const testFamily of [ 'microtest', 'integration', 'benchmark' ]) {
            const load = createSingleConfigModuleLoader('overkill.config.ts', {
                config: {
                    profiles: {
                        selected: { testFamily, files: benchmarkFiles, resourceUsage: { measure: true } }
                    }
                }
            });
            await scope.assert.rejects(async function () {
                await load({ configPath: null, cwd: configFixtureCwd });
            }, {
                type: ConfigError,
                message:
                    'Invalid config file "/overkill-project/overkill.config.ts": FormattedZodError: Validation failed: at profiles.selected: unexpected additional property: "resourceUsage"'
            });
        }
        return scope.assert.collect();
    }),
    test('rejects malformed benchmark profiles and unsupported policy fields', async function (scope) {
        const invalidProfiles: readonly unknown[] = [
            { testFamily: 'benchmark', files: benchmarkFiles, garbageCollection: 'profile-default' },
            { testFamily: 'benchmark', files: benchmarkFiles, garbageCollection: true },
            { testFamily: 'microtest', garbageCollection: 'after-sample' },
            { testFamily: 'benchmark' },
            { testFamily: 'benchmark', files: { include: [] } },
            { testFamily: 'benchmark', files: { include: [ '!source/*.ts' ] } },
            { testFamily: 'benchmark', files: { include: [ '../outside.ts' ] } },
            { testFamily: 'benchmark', files: { sets: {} } },
            { testFamily: 'benchmark', files: { include: [ 'source/*.ts' ], sets: { cold: benchmarkFiles } } },
            { testFamily: 'benchmark', files: benchmarkFiles, coverage: {} },
            { testFamily: 'benchmark', files: benchmarkFiles, execution: { processModel: 'in-process' } },
            {
                testFamily: 'benchmark',
                files: benchmarkFiles,
                execution: { processModel: 'worker-pool', scheduling: 'concurrent' }
            },
            {
                testFamily: 'benchmark',
                files: benchmarkFiles,
                execution: { processModel: 'worker-pool', maxConcurrency: 2 }
            },
            {
                testFamily: 'benchmark',
                files: benchmarkFiles,
                execution: { processModel: 'worker-pool', hedging: { mode: 'tail' } }
            },
            {
                testFamily: 'benchmark',
                files: benchmarkFiles,
                timeouts: { hardMilliseconds: 100, softMilliseconds: 101 }
            },
            { testFamily: 'benchmark', files: benchmarkFiles, reporters: [] }
        ];
        for (const profile of invalidProfiles) {
            const load = createSingleConfigModuleLoader('overkill.config.ts', {
                config: { profiles: { startup: profile } }
            });
            await scope.assert.rejects(async function () {
                await load({ configPath: null, cwd: configFixtureCwd });
            }, { type: ConfigError });
        }
        return scope.assert.collect();
    }),
    test('rejects the separate benchmark namespace and invalid profile names', async function (scope) {
        for (
            const config of [
                { benchmark: { profiles: { startup: { files: benchmarkFiles } } } },
                { profiles: { 'cold/startup': { testFamily: 'benchmark', files: benchmarkFiles } } }
            ]
        ) {
            const load = createSingleConfigModuleLoader('overkill.config.ts', { config });
            await scope.assert.rejects(async function () {
                await load({ configPath: null, cwd: configFixtureCwd });
            }, { type: ConfigError });
        }
        return scope.assert.collect();
    }),
    test('validates in-memory policy and preserves file-origin requirements', function (scope) {
        scope.assert.throws(function () {
            normalizeConfig({ profiles: { unit: { testFamily: 'microtest', timeouts: { hardMilliseconds: 0 } } } });
        }, {
            type: ConfigError,
            message:
                'Invalid config: FormattedZodError: Validation failed: at profiles.unit.timeouts.hardMilliseconds: must be a positive safe integer'
        });
        scope.assert.throws(function () {
            normalizeConfig({ profiles: { unit: { testFamily: 'microtest', coverage: { outputDir: 'coverage' } } } });
        }, { type: ConfigError, message: 'Coverage outputDir requires a loaded config file.' });
        return scope.assert.collect();
    })
]);
