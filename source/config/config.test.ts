import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { type TestScope, suite, test } from '@overkill-dev/test';

import { selectTestProfile } from '../run/test-profile.ts';
import { createReportingContext } from '../engine/reporting-context.ts';
import { defaultMicrotestProfile } from '../test-support/run-command-factory.ts';
import {
    configFixtureCwd,
    createConfigModuleLoader,
    createSingleConfigModuleLoader,
    resolvedConfigFixturePath
} from '../test-support/run-config-module-loader.ts';

import { defaultFailureArtifactPolicy } from '../packages/engine/engine.entry-point.ts';
import {
    defineConfig,
    type LoadedConfig,
    type ProfileConfig,
    type MicrotestProfileConfig
} from '../packages/run/run.entry-point.ts';
import { normalizeCoveragePolicy } from './profile-normalization.ts';

type ConfigModule = {
    readonly config: unknown;
};

function configModule(config: unknown): ConfigModule {
    return { config };
}

async function loadConfigFromModule(fileName: string, module: unknown): Promise<LoadedConfig> {
    return await createSingleConfigModuleLoader(fileName, module)({ configPath: null, cwd: configFixtureCwd });
}

async function loadConfigValue(config: unknown): Promise<LoadedConfig> {
    return await loadConfigFromModule('overkill.config.js', configModule(config));
}

const assertDefaultMicrotestProcessUsage = defineCompositeAssertion({
    name: 'default microtest process usage',
    assert(check, config: LoadedConfig) {
        const profile = selectTestProfile('microtest', config);

        return check.group([ check.deepEqual(profile.processUsage, defaultMicrotestProfile().processUsage) ]);
    }
});

const assertProfileTiming = defineCompositeAssertion({
    name: 'profile timing',
    assert(check, config: LoadedConfig, profileName: string, collection: 'precise' | 'summary') {
        const profile = selectTestProfile(profileName, config);

        return check.group([ check.deepEqual(profile.timings, { collection }) ]);
    }
});

function requireMicrotestProfile(
    profile: ProfileConfig | undefined
): MicrotestProfileConfig {
    if (profile === undefined) {
        throw new Error('Expected profile to satisfy defined.');
    }

    if (profile.testFamily !== 'microtest') {
        throw new TypeError('Expected a microtest profile.');
    }

    return profile;
}

export const testNode = suite('Configuration loading', [
    test('defineConfig() returns the project config unchanged', function (scope) {
        const projectConfig = { runtimeStateDir: 'target/overkill-state' };

        scope.assert.equal(defineConfig(projectConfig), projectConfig);

        return scope.assert.collect();
    }),
    test('returns defaults when no config exists', async function (scope) {
        const config = await createConfigModuleLoader({})({ configPath: null, cwd: configFixtureCwd });

        scope.assert.equal(config.configPath, null);
        scope.assert.deepEqual(config.loader, { sourceMaps: false, stripMode: 'strip-only' });
        scope.assert.equal(
            typeof config.outputRenderer(createReportingContext({ projectRoot: null })).render,
            'function'
        );
        scope.assert.deepEqual(config.profiles, {
            microtest: defaultMicrotestProfile()
        });
        scope.assert.equal(config.reporters, null);
        scope.assert.null(config.runtimeStateDir);

        return scope.assert.collect();
    }),
    test('normalizes microtest coverage policy', async function (scope) {
        const config = await loadConfigValue({
            profiles: {
                microtest: {
                    coverage: {
                        outputDir: 'target/coverage',
                        outputs: [ 'text', 'json', 'text' ],
                        sources: {
                            exclude: [ '**/*.generated.ts' ],
                            include: [ 'source/**/*.ts' ],
                            mode: 'all'
                        },
                        thresholds: { branches: 70, functions: 80, lines: 90 }
                    },
                    testFamily: 'microtest'
                },
                loaded: {
                    coverage: {
                        outputDir: '/overkill-project/absolute-coverage',
                        sources: { mode: 'loaded' }
                    },
                    testFamily: 'microtest'
                },
                raw: {
                    coverage: { outputs: [] },
                    testFamily: 'microtest'
                }
            }
        });
        const microtestProfile = requireMicrotestProfile(config.profiles.microtest);
        const loadedProfile = requireMicrotestProfile(config.profiles.loaded);
        const rawProfile = requireMicrotestProfile(config.profiles.raw);

        scope.assert.deepEqual(microtestProfile.coverage, {
            outputDirectory: resolvedConfigFixturePath('target/coverage'),
            outputs: [ 'text', 'json' ],
            sources: {
                exclude: [ '**/*.generated.ts' ],
                include: [ 'source/**/*.ts' ],
                mode: 'all'
            },
            thresholds: { branches: 70, functions: 80, lines: 90 }
        });
        scope.assert.deepEqual(rawProfile.coverage, {
            outputDirectory: null,
            outputs: [],
            sources: { exclude: [], mode: 'loaded' },
            thresholds: { branches: null, functions: null, lines: null }
        });
        scope.assert.deepEqual(loadedProfile.coverage, {
            outputDirectory: '/overkill-project/absolute-coverage',
            outputs: [ 'v8', 'lcov' ],
            sources: { exclude: [], mode: 'loaded' },
            thresholds: { branches: null, functions: null, lines: null }
        });

        return scope.assert.collect();
    }),
    test('coverage output directories require a loaded config file', function (scope) {
        scope.assert.throws(function normalizeOutputWithoutConfig() {
            normalizeCoveragePolicy({ outputDir: 'coverage' }, null);
        }, { message: 'Coverage outputDir requires a loaded config file.' });

        return scope.assert.collect();
    }),
    test('normalizes timing policies', async function (scope) {
        const config = await loadConfigValue({
            profiles: {
                precise: {
                    failureArtifacts: defaultFailureArtifactPolicy,
                    testFamily: 'microtest',
                    timings: { collection: 'precise' }
                },
                summary: {
                    failureArtifacts: defaultFailureArtifactPolicy,
                    testFamily: 'microtest',
                    timings: { collection: 'summary' }
                }
            }
        });
        scope.assert(assertProfileTiming, config, 'microtest', 'summary');
        scope.assert(assertProfileTiming, config, 'precise', 'precise');
        scope.assert(assertProfileTiming, config, 'summary', 'summary');

        return scope.assert.collect();
    }),
    test('discovers a native TypeScript named config export', async function (scope) {
        const config = await loadConfigFromModule(
            'overkill.config.ts',
            configModule({
                loader: { sourceMaps: true, stripMode: 'strip-only' },
                runtimeStateDir: 'target/overkill-state'
            })
        );

        scope.assert.equal(config.configPath, resolvedConfigFixturePath('overkill.config.ts'));
        scope.assert.deepEqual(config.loader, { sourceMaps: true, stripMode: 'strip-only' });
        scope.assert(assertDefaultMicrotestProcessUsage, config);
        scope.assert.equal(config.reporters, null);
        scope.assert.equal(config.runtimeStateDir, 'target/overkill-state');

        return scope.assert.collect();
    }),
    test('discovers a JavaScript named config export', async function (scope) {
        const config = await loadConfigValue({ runtimeStateDir: 'target/js-config-state' });

        scope.assert.equal(config.configPath, resolvedConfigFixturePath('overkill.config.js'));
        scope.assert.equal(config.runtimeStateDir, 'target/js-config-state');

        return scope.assert.collect();
    }),
    test('loads microtest process usage policy', async function (scope: TestScope) {
        const config = await loadConfigValue({
            profiles: {
                microtest: {
                    testFamily: 'microtest',
                    processUsage: {
                        measure: true,
                        budgets: {
                            activeResourceCount: 4,
                            javaScriptEngineHeapBytes: 100,
                            residentSetBytes: 200,
                            residentSetGrowthBytesPerSecond: 50
                        },
                        samplingIntervalMilliseconds: 25
                    }
                }
            }
        });
        const profile = selectTestProfile('microtest', config);

        scope.require.defined(profile);
        scope.assert.deepEqual(
            profile,
            defaultMicrotestProfile({
                processUsage: {
                    budgets: {
                        activeResourceCount: 4,
                        javaScriptEngineHeapBytes: 100,
                        residentSetBytes: 200,
                        residentSetGrowthBytesPerSecond: 50
                    },
                    measure: true,
                    samplingIntervalMilliseconds: 25
                }
            })
        );

        return scope.assert.collect();
    }),
    test('normalizes named profile overrides', async function (scope: TestScope) {
        const config = await loadConfigValue({
            profiles: {
                microtest: {
                    testFamily: 'microtest',
                    processUsage: {
                        measure: true,
                        samplingIntervalMilliseconds: 25
                    }
                },
                safe: {
                    testFamily: 'microtest',
                    execution: {
                        maxConcurrency: 'unlimited',
                        processModel: 'in-process',
                        scheduling: 'serial'
                    },
                    processUsage: {
                        measure: true,
                        budgets: { residentSetBytes: null }
                    },
                    timeouts: { hardMilliseconds: 2000 }
                }
            }
        });
        const profile = selectTestProfile('safe', config);

        scope.require.defined(profile);
        scope.assert.deepEqual(
            profile,
            defaultMicrotestProfile({
                execution: {
                    maxConcurrency: 'unlimited',
                    processModel: 'in-process',
                    scheduling: 'serial'
                },
                processUsage: {
                    budgets: { residentSetBytes: null },
                    measure: true
                },
                timeouts: { hardMilliseconds: 2000 }
            })
        );

        return scope.assert.collect();
    }),
    test('normalizes unmeasured named profile overrides', async function (scope: TestScope) {
        const config = await loadConfigValue({
            profiles: {
                safe: {
                    testFamily: 'microtest',
                    timeouts: {
                        hardMilliseconds: 2000,
                        softMilliseconds: 300
                    }
                }
            }
        });
        const profile = selectTestProfile('safe', config);

        scope.require.defined(profile);
        scope.assert.deepEqual(
            profile,
            defaultMicrotestProfile({
                timeouts: {
                    hardMilliseconds: 2000,
                    softMilliseconds: 300
                }
            })
        );

        return scope.assert.collect();
    }),
    test('inherits unmeasured named profile defaults', async function (scope: TestScope) {
        const config = await loadConfigValue({
            profiles: {
                safe: {
                    testFamily: 'microtest',
                    processUsage: { measure: false }
                }
            }
        });
        const profile = selectTestProfile('safe', config);

        scope.require.defined(profile);
        scope.assert.deepEqual(profile, defaultMicrotestProfile());

        return scope.assert.collect();
    }),
    test('rejects unknown config keys', async function (scope) {
        await scope.assert.rejects(async function loadInvalidConfig() {
            await loadConfigValue({ include: [ 'source' ] });
        }, {
            message:
                'Invalid config file "/overkill-project/overkill.config.js": FormattedZodError: Validation failed: unexpected additional property: "include"'
        });

        return scope.assert.collect();
    }),
    test('rejects profiles without a test family', async function (scope) {
        await scope.assert.rejects(async function loadInvalidConfig() {
            await loadConfigValue({
                profiles: { microtest: {} }
            });
        }, {
            message:
                'Invalid config file "/overkill-project/overkill.config.js": FormattedZodError: Validation failed: at profiles.microtest.testFamily: missing property'
        });

        return scope.assert.collect();
    }),
    test('rejects unsupported profile test families', async function (scope) {
        await scope.assert.rejects(async function loadInvalidConfig() {
            await loadConfigValue({
                profiles: {
                    backend: { testFamily: 'unknown-family' }
                }
            });
        }, {
            message:
                'Invalid config file "/overkill-project/overkill.config.js": FormattedZodError: Validation failed: at profiles.backend.testFamily: invalid value doesn’t match expected union'
        });

        return scope.assert.collect();
    }),
    test('rejects process budgets without measurement', async function (scope) {
        await scope.assert.rejects(async function loadInvalidConfig() {
            await loadConfigValue({
                profiles: {
                    microtest: {
                        testFamily: 'microtest',
                        processUsage: {
                            budgets: { residentSetBytes: 200 }
                        }
                    }
                }
            });
        }, {
            message:
                'Invalid config file "/overkill-project/overkill.config.js": FormattedZodError: Validation failed: at profiles.microtest.processUsage: unexpected additional property: "budgets"'
        });

        return scope.assert.collect();
    }),
    test('rejects invalid process usage numbers', async function (scope) {
        await scope.assert.rejects(async function loadInvalidConfig() {
            await loadConfigValue({
                profiles: {
                    microtest: {
                        testFamily: 'microtest',
                        processUsage: {
                            measure: true,
                            samplingIntervalMilliseconds: 0
                        }
                    }
                }
            });
        }, {
            message:
                'Invalid config file "/overkill-project/overkill.config.js": FormattedZodError: Validation failed: at profiles.microtest.processUsage.samplingIntervalMilliseconds: must be a positive safe integer'
        });

        return scope.assert.collect();
    }),
    test('rejects unknown microtest profile keys', async function (scope) {
        await scope.assert.rejects(async function loadInvalidConfig() {
            await loadConfigValue({
                profiles: {
                    microtest: {
                        testFamily: 'microtest',
                        processUsage: {
                            measure: true,
                            budgets: {}
                        },
                        unknownPolicy: true
                    }
                }
            });
        }, {
            message:
                'Invalid config file "/overkill-project/overkill.config.js": FormattedZodError: Validation failed: at profiles.microtest: unexpected additional property: "unknownPolicy"'
        });

        return scope.assert.collect();
    }),
    test('rejects invalid profile names', async function (scope) {
        await scope.assert.rejects(async function loadInvalidConfig() {
            await loadConfigValue({
                profiles: {
                    'backend/http': { testFamily: 'microtest' }
                }
            });
        }, {
            message:
                'Invalid profile name "backend/http". Profile names may only contain letters, numbers, dots, underscores, and hyphens.'
        });

        return scope.assert.collect();
    })
]);
