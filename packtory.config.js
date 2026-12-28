import fs from 'node:fs/promises';
import path from 'node:path';

const projectFolder = process.cwd();
const rootPackageJson = JSON.parse(await fs.readFile(path.join(projectFolder, 'package.json'), 'utf8'));

const packageMetadata = {
    author: rootPackageJson.author,
    bugs: rootPackageJson.bugs,
    homepage: rootPackageJson.homepage,
    keywords: rootPackageJson.keywords,
    license: rootPackageJson.license,
    repository: rootPackageJson.repository,
    engines: rootPackageJson.engines
};

const benchmarkHtmlClientAsset = {
    inputFilePath: path.join(projectFolder, 'target/benchmark-html/client.txt'),
    targetFilePath: 'reporters/benchmark-html-assets/client.txt'
};

const packageFilterEnvironmentVariable = 'PACKTORY_INCLUDED_PACKAGES';

function selectPackages(packages) {
    const rawValue = process.env[packageFilterEnvironmentVariable];

    if (rawValue === undefined) {
        return packages;
    }

    const includedPackages = new Set(
        rawValue
            .split(',')
            .map(function trimPackageName(name) {
                return name.trim();
            })
            .filter(Boolean)
    );
    return packages.filter(function includePackage(packageConfig) {
        return includedPackages.has(packageConfig.name);
    });
}

function moduleRoot(sourcePath) {
    return {
        javaScript: `${sourcePath}.js`,
        declarationFile: `${sourcePath}.d.ts`
    };
}

function packageModules(exports) {
    return Object.entries(exports).map(function packageModule([ exportPath, root ]) {
        return { export: exportPath, root };
    });
}

function packageDefinition(packageSettings) {
    const { name, description, ...settings } = packageSettings;

    return {
        name: `@overkill-dev/${name}`,
        roots: { main: moduleRoot(`packages/${name}/${name}.entry-point`) },
        additionalFiles: [ {
            inputFilePath: path.join(projectFolder, `source/packages/${name}/readme.md`),
            targetFilePath: 'readme.md'
        } ],
        additionalPackageManifestAttributes: { ...packageMetadata, description },
        ...settings
    };
}

function defineEngineAdapterPackage(name, description) {
    return { name, description, bundlePeerDependencies: [ '@overkill-dev/engine' ] };
}

export const configuration = {
    registrySettings: {
        authentication: {
            publish: { type: 'npm-open-identity-connect', provider: 'automatic' },
            metadata: 'automatic'
        }
    },
    checks: {
        typeScriptIntegrity: { enabled: true, declarations: 'all' },
        noDevelopmentDependencyImports: { enabled: true },
        noUnusedBundleDependencies: { enabled: false },
        uniqueTargetPaths: { enabled: true },
        noUnexposedExecutables: { enabled: true },
        nodeEngineCompatibility: { enabled: true },
        noDuplicatedFiles: { enabled: false },
        requiredFiles: { enabled: true, files: [ 'LICENSE', 'readme.md' ] }
    },
    commonPackageSettings: {
        sourcesFolder: path.join(projectFolder, 'target/package-build/source'),
        mainPackageManifest: rootPackageJson,
        includeSourceMapFiles: true,
        publishSettings: {
            access: 'public',
            provenance: { type: 'automatic' }
        },
        additionalFiles: [ { inputFilePath: path.join(projectFolder, 'LICENSE'), targetFilePath: 'LICENSE' } ]
    },
    packages: selectPackages([
        {
            name: 'engine',
            description: 'Core Overkill engine primitives and execution model.',
            roots: {
                assertionProtocol: moduleRoot('packages/engine/assertion-protocol.entry-point'),
                main: moduleRoot('packages/engine/engine.entry-point'),
                rawComparison: moduleRoot('compare/raw-comparison'),
                testBackbone: moduleRoot('packages/engine/test-backbone.entry-point')
            },
            defaultModuleRoot: 'main'
        },
        defineEngineAdapterPackage('assert', 'Reusable Overkill assertion-extension helpers.'),
        {
            name: 'eslint-plugin',
            description: 'ESLint rules for Overkill test authoring.',
            packageInterface: { modules: packageModules({ '.': 'main' }) },
            mainPackageManifest: {
                ...rootPackageJson,
                peerDependencies: { eslint: '^10.7.0', typescript: '~6.0.3' }
            }
        },
        {
            name: 'eslint-test',
            description: 'ESLint rule and configuration checks, fixtures, and generated properties.',
            roots: {
                main: moduleRoot('packages/eslint-test/eslint-test.entry-point'),
                typescript: moduleRoot('eslint-test/typescript-parser')
            },
            packageInterface: {
                modules: packageModules({ '.': 'main' }),
                privateRoots: [ 'typescript' ]
            },
            bundleDependencies: [ '@overkill-dev/property' ],
            bundlePeerDependencies: [
                '@overkill-dev/engine',
                '@overkill-dev/assert',
                '@overkill-dev/simulation',
                '@overkill-dev/resources',
                '@overkill-dev/run'
            ]
        },
        defineEngineAdapterPackage('doubles', 'Explicit Overkill test doubles.'),
        {
            name: 'simulation',
            description: 'Finite simulation descriptors and simulated server launchers for Overkill.',
            roots: {
                http: moduleRoot('packages/simulation/http.entry-point'),
                main: moduleRoot('packages/simulation/simulation.entry-point'),
                nodePlatform: moduleRoot('platform/install-node-platform'),
                platform: moduleRoot('platform/platform'),
                transcript: moduleRoot('packages/simulation/transcript.entry-point'),
                utf8ByteLength: moduleRoot('utf8-byte-length')
            },
            packageInterface: {
                modules: packageModules({
                    '.': 'main',
                    './http': 'http',
                    './node-platform': 'nodePlatform',
                    './platform': 'platform',
                    './transcript': 'transcript',
                    './utf8-byte-length': 'utf8ByteLength'
                })
            }
        },
        {
            name: 'resources',
            description: 'Typed Overkill resource and runtime descriptors.',
            roots: {
                main: moduleRoot('packages/resources/resources.entry-point'),
                attachmentContext: moduleRoot('packages/resources/attachment-context.entry-point'),
                composition: moduleRoot('packages/resources/resource-composition.entry-point'),
                jsonFrameLimiter: moduleRoot('json-frame-limiter'),
                packageVersion: moduleRoot('package-version')
            },
            packageInterface: {
                modules: packageModules({
                    '.': 'main',
                    './attachment-context': 'attachmentContext',
                    './composition': 'composition',
                    './json-frame-limiter': 'jsonFrameLimiter',
                    './package-version': 'packageVersion'
                })
            },
            bundlePeerDependencies: [ '@overkill-dev/simulation' ]
        },
        {
            name: 'run',
            description: 'Overkill run resolution and orchestration.',
            bundlePeerDependencies: [ '@overkill-dev/engine' ],
            roots: {
                attachmentConnection: { javaScript: 'run/attachment-connection.js' },
                attachmentRun: { javaScript: 'run/attachment-run.js' },
                baselineCommands: moduleRoot('run/baseline-commands'),
                baselineOperations: { javaScript: 'run/baseline-operations.js' },
                baselinePreparation: { javaScript: 'run/baseline-preparation.js' },
                benchmarkCommands: moduleRoot('run/benchmark-commands'),
                benchmarkBaselineCommands: { javaScript: 'run/benchmark-baseline-commands.js' },
                benchmarkBaselineExecution: { javaScript: 'run/benchmark-baseline-execution.js' },
                benchmarkBaselineOperations: { javaScript: 'run/benchmark-baseline-operations.js' },
                benchmarkBaselineRun: { javaScript: 'run/benchmark-baseline-run.js' },
                benchmarkBaselineSession: { javaScript: 'run/benchmark-baseline-session.js' },
                benchmarkCalibration: { javaScript: 'run/benchmark-calibration.js' },
                propertyCodec: moduleRoot('packages/run/property-codec.entry-point'),
                childProcess: { javaScript: 'run/child-process.entry-point.js' },
                corpusCodecChild: { javaScript: 'run/corpus-codec.entry-point.js' },
                corpusCommands: moduleRoot('run/corpus-commands'),
                witnessReplayPreparation: moduleRoot('run/witness-replay-preparation'),
                replayCommands: moduleRoot('run/replay-commands'),
                replaySelection: moduleRoot('run/replay-command'),
                replayTerminal: moduleRoot('run/replay-terminal'),
                replayPreparation: moduleRoot('run/replay-preparation'),
                witnessReplayCommand: moduleRoot('run/witness-replay-cli'),
                benchmarkCalibrationChild: { javaScript: 'run/benchmark-calibration.entry-point.js' },
                benchmarkHost: { javaScript: 'run/benchmark-host.js' },
                benchmarkNormalizationPreparation: { javaScript: 'run/benchmark-normalization-preparation.js' },
                benchmarkGarbageCollection: { javaScript: 'run/benchmark-garbage-collection.js' },
                benchmarkExecutionEnvironment: { javaScript: 'run/benchmark-execution-environment.js' },
                benchmarkPlacement: { javaScript: 'run/benchmark-placement.js' },
                benchmarkProfileEvidence: moduleRoot('run/benchmark-profile-evidence'),
                benchmarkProfilePass: { javaScript: 'run/benchmark-profile-pass.js' },
                benchmarkProfileReport: { javaScript: 'run/benchmark-profile-report.js' },
                hostCalibration: moduleRoot('packages/run/benchmark-calibration.entry-point'),
                commandLine: moduleRoot('packages/run/command-line.entry-point'),
                config: moduleRoot('packages/run/config.entry-point'),
                coverageSession: { javaScript: 'run/coverage-session.js' },
                executionSessionChild: { javaScript: 'run/execution-session-child.js' },
                executionSessionEnvironment: { javaScript: 'run/execution-session-environment.js' },
                filters: moduleRoot('packages/run/filters.entry-point'),
                frozenPolicy: moduleRoot('packages/run/frozen-policy.entry-point'),
                historyCommands: moduleRoot('run/history-commands'),
                historyCaseCommand: { javaScript: 'run/history-case-command.js' },
                historyCompareCommand: { javaScript: 'run/history-compare-command.js' },
                historyShowCommand: { javaScript: 'run/history-run-commands.js' },
                historyRunSummaries: { javaScript: 'run/history-run-summaries.js' },
                caseHistoryInspection: { javaScript: 'run/case-history-inspection.js' },
                runComparison: moduleRoot('run/run-comparison'),
                runInspection: moduleRoot('run/run-inspection'),
                runInspectionQuery: moduleRoot('run/run-inspection-query'),
                historyMaintenance: { javaScript: 'run/history-maintenance.js' },
                localCoverage: { javaScript: 'run/run-local-coverage.js' },
                main: moduleRoot('packages/run/run.entry-point'),
                nodeCommandLineRunner: moduleRoot('run/node-command-line-runner.entry-point'),
                nodeFamilyResolution: moduleRoot('run/node-family-resolution'),
                projectStore: moduleRoot('packages/run/project-store.entry-point'),
                recordedCoverage: { javaScript: 'run/recorded-coverage-run.js' },
                recordedRun: { javaScript: 'run/recorded-run.js' },
                resourceLifecycle: moduleRoot('packages/run/resource-lifecycle.entry-point'),
                snapshotPreparation: { javaScript: 'run/snapshot-preparation.js' },
                transcriptStore: moduleRoot('packages/run/transcript-store.entry-point'),
                workerPoolWorker: { javaScript: 'run/worker-pool-bootstrap.entry-point.js' }
            },
            packageInterface: {
                modules: packageModules({
                    '.': 'main',
                    './benchmark-calibration': 'hostCalibration',
                    './benchmark-profile-evidence': 'benchmarkProfileEvidence',
                    './command-line': 'commandLine',
                    './config': 'config',
                    './filters': 'filters',
                    './frozen-policy': 'frozenPolicy',
                    './project-store': 'projectStore',
                    './property-codec': 'propertyCodec',
                    './resource-lifecycle': 'resourceLifecycle',
                    './transcript-store': 'transcriptStore'
                }),
                privateRoots: [
                    'attachmentConnection',
                    'attachmentRun',
                    'baselineCommands',
                    'baselineOperations',
                    'baselinePreparation',
                    'benchmarkCommands',
                    'benchmarkBaselineCommands',
                    'benchmarkBaselineExecution',
                    'benchmarkBaselineOperations',
                    'benchmarkBaselineRun',
                    'benchmarkBaselineSession',
                    'benchmarkCalibration',
                    'benchmarkCalibrationChild',
                    'childProcess',
                    'corpusCodecChild',
                    'corpusCommands',
                    'witnessReplayPreparation',
                    'replayCommands',
                    'replaySelection',
                    'replayTerminal',
                    'replayPreparation',
                    'witnessReplayCommand',
                    'benchmarkHost',
                    'benchmarkNormalizationPreparation',
                    'benchmarkGarbageCollection',
                    'benchmarkExecutionEnvironment',
                    'benchmarkPlacement',
                    'benchmarkProfilePass',
                    'benchmarkProfileReport',
                    'coverageSession',
                    'executionSessionChild',
                    'executionSessionEnvironment',
                    'historyCommands',
                    'historyCaseCommand',
                    'historyCompareCommand',
                    'historyShowCommand',
                    'historyRunSummaries',
                    'caseHistoryInspection',
                    'runComparison',
                    'runInspection',
                    'runInspectionQuery',
                    'historyMaintenance',
                    'localCoverage',
                    'nodeCommandLineRunner',
                    'nodeFamilyResolution',
                    'recordedCoverage',
                    'recordedRun',
                    'snapshotPreparation',
                    'workerPoolWorker'
                ]
            }
        },
        {
            name: 'baselines',
            description: 'Shared Overkill baseline models and performance adapter contracts.',
            roots: {
                main: moduleRoot('packages/baselines/baselines.entry-point'),
                executionContext: moduleRoot('packages/baselines/execution-context.entry-point')
            },
            defaultModuleRoot: 'main',
            bundlePeerDependencies: [ '@overkill-dev/engine' ]
        },
        {
            name: 'bench',
            description: 'Workload measurement and performance budgets for Overkill benchmark suites.',
            roots: {
                main: moduleRoot('packages/bench/bench.entry-point'),
                processHelper: { javaScript: 'packages/bench/process-helper.entry-point.js' },
                processNodeProbe: { javaScript: 'packages/bench/process-node-probe.entry-point.js' },
                benchmarkProfiling: { javaScript: 'bench/benchmark-profiling.js' },
                childProfileCapture: { javaScript: 'bench/child-profile-capture.js' },
                moduleImport: { javaScript: 'packages/bench/module-import.entry-point.js' },
                resourceWrapperSession: { javaScript: 'packages/test/resource-wrapper-session.js' },
                calibration: moduleRoot('packages/bench/calibration.entry-point')
            },
            packageInterface: {
                modules: packageModules({ '.': 'main', './calibration': 'calibration' }),
                privateRoots: [
                    'processHelper',
                    'processNodeProbe',
                    'benchmarkProfiling',
                    'childProfileCapture',
                    'moduleImport',
                    'resourceWrapperSession'
                ]
            },
            bundlePeerDependencies: [
                '@overkill-dev/engine',
                '@overkill-dev/simulation',
                '@overkill-dev/resources',
                '@overkill-dev/run'
            ]
        },
        {
            name: 'type-test',
            description: 'Original-source type assertions for Overkill.',
            roots: {
                main: moduleRoot('packages/type-test/type-test.entry-point'),
                backend: { javaScript: 'packages/type-test/family-backend.entry-point.js' }
            },
            packageInterface: {
                modules: packageModules({ '.': 'main' }),
                privateRoots: [ 'backend' ]
            },
            bundlePeerDependencies: [ '@overkill-dev/engine' ]
        },
        {
            name: 'stryker-runner',
            description: 'First-party Stryker TestRunner plugin for Overkill.',
            roots: {
                main: moduleRoot('packages/stryker-runner/stryker-runner.entry-point'),
                mutationLifecycle: { javaScript: 'packages/stryker-runner/mutation-lifecycle.js' }
            },
            packageInterface: {
                modules: packageModules({ '.': 'main' }),
                privateRoots: [ 'mutationLifecycle' ]
            },
            bundlePeerDependencies: [ '@overkill-dev/engine', '@overkill-dev/run' ]
        },
        {
            name: 'linearizability',
            description: 'Bounded concurrent-history checking above the Overkill model core.',
            packageInterface: { modules: packageModules({ '.': 'main' }) },
            bundlePeerDependencies: [
                '@overkill-dev/model',
                '@overkill-dev/engine',
                '@overkill-dev/property',
                '@overkill-dev/assert'
            ]
        },
        {
            name: 'differential',
            description: 'Differential comparisons above the Overkill property core.',
            packageInterface: { modules: packageModules({ '.': 'main' }) },
            bundlePeerDependencies: [ '@overkill-dev/engine', '@overkill-dev/property' ]
        },
        {
            name: 'model',
            description: 'Sequential model-based testing above the Overkill property core.',
            packageInterface: { modules: packageModules({ '.': 'main' }) },
            bundlePeerDependencies: [ '@overkill-dev/engine', '@overkill-dev/property' ]
        },
        {
            name: 'browser',
            description: 'Browser runtimes for Overkill integration tests.',
            packageInterface: { modules: packageModules({ '.': 'main' }) },
            mainPackageManifest: {
                ...rootPackageJson,
                peerDependencies: { 'playwright-core': '^1.66.0' }
            },
            bundlePeerDependencies: [ '@overkill-dev/resources' ]
        },
        {
            name: 'property',
            description: 'Generator-driven property test authoring for Overkill.',
            packageInterface: { modules: packageModules({ '.': 'main' }) },
            bundlePeerDependencies: [
                '@overkill-dev/engine',
                '@overkill-dev/simulation',
                '@overkill-dev/resources',
                '@overkill-dev/run'
            ]
        },
        {
            name: 'test',
            description: 'Standard Overkill distribution and command-line binary.',
            bundleDependencies: [
                '@overkill-dev/assert',
                '@overkill-dev/bench',
                '@overkill-dev/baselines',
                '@overkill-dev/doubles',
                '@overkill-dev/engine',
                '@overkill-dev/property',
                '@overkill-dev/output-renderer-github-actions',
                '@overkill-dev/reporter-benchmark-html',
                '@overkill-dev/reporter-brief',
                '@overkill-dev/reporter-dot',
                '@overkill-dev/reporter-line',
                '@overkill-dev/resources',
                '@overkill-dev/run',
                '@overkill-dev/simulation'
            ],
            roots: {
                assert: moduleRoot('packages/test/assert.entry-point'),
                baselines: moduleRoot('packages/test/baselines.entry-point'),
                bench: moduleRoot('packages/test/bench.entry-point'),
                compatibility: moduleRoot('packages/test/compatibility.entry-point'),
                config: moduleRoot('packages/test/config.entry-point'),
                main: moduleRoot('packages/test/test.entry-point'),
                overkill: { javaScript: 'packages/test/overkill.entry-point.js' },
                property: moduleRoot('packages/test/property.entry-point'),
                reporters: moduleRoot('packages/test/reporters.entry-point'),
                resources: moduleRoot('packages/test/resources.entry-point'),
                resourceWrapperSession: { javaScript: 'packages/test/resource-wrapper-session.js' },
                simulation: moduleRoot('packages/test/simulation.entry-point')
            },
            packageInterface: {
                modules: packageModules({
                    '.': 'main',
                    './assert': 'assert',
                    './baselines': 'baselines',
                    './bench': 'bench',
                    './compatibility': 'compatibility',
                    './config': 'config',
                    './property': 'property',
                    './reporters': 'reporters',
                    './resources': 'resources',
                    './simulation': 'simulation'
                }),
                executables: [
                    {
                        name: 'overkill',
                        root: 'overkill'
                    }
                ],
                privateRoots: [ 'resourceWrapperSession' ]
            }
        },
        defineEngineAdapterPackage('reporter-line', 'Human-readable Overkill line reporter family.'),
        defineEngineAdapterPackage('reporter-brief', 'Token-conscious Overkill managed stdout reporter.'),
        defineEngineAdapterPackage('reporter-dot', 'Compact Overkill dot progress reporter.'),
        {
            name: 'reporter-benchmark-html',
            description: 'Interactive offline HTML reports for Overkill benchmarks.',
            bundlePeerDependencies: [ '@overkill-dev/engine', '@overkill-dev/baselines' ],
            additionalFiles: [
                {
                    inputFilePath: path.join(projectFolder, 'source/packages/reporter-benchmark-html/readme.md'),
                    targetFilePath: 'readme.md'
                },
                benchmarkHtmlClientAsset
            ]
        },
        defineEngineAdapterPackage('reporter-opentelemetry', 'OTLP JSON file reporter for Overkill timing data.'),
        defineEngineAdapterPackage(
            'output-renderer-github-actions',
            'GitHub Actions renderer for Overkill managed output.'
        )
    ]
        .map(packageDefinition))
};
