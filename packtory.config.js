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

const browserPackageDescription = 'Browser runtimes and page checks for Overkill integration tests.';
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
        noUnusedBundleDependencies: { enabled: true },
        uniqueTargetPaths: { enabled: true },
        noUnexposedExecutables: { enabled: true },
        nodeEngineCompatibility: { enabled: true },
        noDuplicatedFiles: { enabled: true, allowList: [ path.join(projectFolder, 'LICENSE') ] },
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
                adapterFacts: moduleRoot('config/adapter-facts'),
                assertionProtocol: moduleRoot('packages/engine/assertion-protocol.entry-point'),
                fileStore: moduleRoot('file-store'),
                htmlEncoding: moduleRoot('html-encoding'),
                main: moduleRoot('packages/engine/engine.entry-point'),
                pagePlatform: moduleRoot('platform/install-page-platform'),
                privateCacheDirectory: moduleRoot('private-cache-directory'),
                rawComparison: moduleRoot('compare/raw-comparison'),
                resourceBinding: moduleRoot('packages/engine/resource-binding.entry-point'),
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
            packageInterface: { modules: packageModules({ '.': 'main' }) },
            bundleDependencies: [ '@overkill-dev/property' ],
            bundlePeerDependencies: [ '@overkill-dev/engine', '@overkill-dev/assert', '@overkill-dev/resources' ]
        },
        {
            name: 'doubles',
            description: 'Explicit Overkill test doubles.',
            bundlePeerDependencies: [ '@overkill-dev/engine', '@overkill-dev/assert' ]
        },
        {
            name: 'simulation',
            description: 'Finite simulation descriptors and simulated server launchers for Overkill.',
            roots: {
                http: moduleRoot('packages/simulation/http.entry-point'),
                main: moduleRoot('packages/simulation/simulation.entry-point'),
                transcript: moduleRoot('packages/simulation/transcript.entry-point'),
                transcriptStore: moduleRoot('transcript/transcript-store')
            },
            packageInterface: {
                modules: packageModules({
                    '.': 'main',
                    './http': 'http',
                    './transcript': 'transcript',
                    './transcript-store': 'transcriptStore'
                })
            },
            bundlePeerDependencies: [ '@overkill-dev/engine' ]
        },
        {
            name: 'resources',
            description: 'Typed Overkill resource and runtime descriptors.',
            roots: {
                main: moduleRoot('packages/resources/resources.entry-point'),
                attachmentContext: moduleRoot('packages/resources/attachment-context.entry-point'),
                authoringInput: moduleRoot('packages/test/authoring-input'),
                authoringSourceLocations: moduleRoot('packages/test/authoring-source-locations'),
                authoringTable: moduleRoot('packages/test/table-authoring'),
                authoringTestData: moduleRoot('packages/test/authoring-test-data'),
                authoringTestNode: moduleRoot('authoring/test-node-authoring'),
                checkSession: moduleRoot('resources/resource-checks'),
                composition: moduleRoot('packages/resources/resource-composition.entry-point'),
                definitions: moduleRoot('resources/resources'),
                inPage: moduleRoot('packages/resources/in-page.entry-point'),
                jsonFrameLimiter: moduleRoot('json-frame-limiter'),
                lifecycleComposition: moduleRoot('resources/resource-lifecycle-composition'),
                managedLifecycle: moduleRoot('resources/managed-resource-lifecycle'),
                packageVersion: moduleRoot('package-version'),
                runner: moduleRoot('packages/resources/runner.entry-point'),
                wrapperComposition: moduleRoot('packages/test/resource-wrapper-composition'),
                wrapperData: moduleRoot('packages/test/resource-wrapper-data'),
                wrapperError: moduleRoot('resources/resource-wrapper-error')
            },
            packageInterface: {
                modules: packageModules({
                    '.': 'main',
                    './attachment-context': 'attachmentContext',
                    './authoring/input': 'authoringInput',
                    './authoring/source-locations': 'authoringSourceLocations',
                    './authoring/table': 'authoringTable',
                    './authoring/test-data': 'authoringTestData',
                    './authoring/test-node': 'authoringTestNode',
                    './check-session': 'checkSession',
                    './composition': 'composition',
                    './definitions': 'definitions',
                    './in-page': 'inPage',
                    './json-frame-limiter': 'jsonFrameLimiter',
                    './lifecycle-composition': 'lifecycleComposition',
                    './managed-lifecycle': 'managedLifecycle',
                    './package-version': 'packageVersion',
                    './runner': 'runner',
                    './wrapper-composition': 'wrapperComposition',
                    './wrapper-data': 'wrapperData',
                    './wrapper-error': 'wrapperError'
                })
            },
            bundlePeerDependencies: [ '@overkill-dev/engine', '@overkill-dev/simulation' ]
        },
        {
            name: 'run',
            description: 'Overkill run resolution and orchestration.',
            bundlePeerDependencies: [
                '@overkill-dev/engine',
                '@overkill-dev/simulation',
                '@overkill-dev/resources',
                '@overkill-dev/baselines',
                '@overkill-dev/reporter-line',
                '@overkill-dev/reporter-brief'
            ],
            roots: {
                childProcess: { javaScript: 'run/child-process.entry-point.js' },
                commandLine: moduleRoot('packages/run/command-line.entry-point'),
                config: moduleRoot('packages/run/config.entry-point'),
                debugRequest: moduleRoot('run/run-debug'),
                filters: moduleRoot('packages/run/filters.entry-point'),
                frozenPolicy: moduleRoot('packages/run/frozen-policy.entry-point'),
                hostCalibration: moduleRoot('packages/run/benchmark-calibration.entry-point'),
                benchmarkProfileEvidence: moduleRoot('run/benchmark-profile-evidence'),
                main: moduleRoot('packages/run/run.entry-point'),
                projectStore: moduleRoot('packages/run/project-store.entry-point'),
                propertyCodec: moduleRoot('packages/run/property-codec.entry-point'),
                replayOptions: moduleRoot('run/replay-options'),
                resourceLifecycle: moduleRoot('packages/run/resource-lifecycle.entry-point'),
                transcriptRecording: moduleRoot('packages/run/transcript-recording.entry-point'),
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
                    './debug-request': 'debugRequest',
                    './filters': 'filters',
                    './frozen-policy': 'frozenPolicy',
                    './project-store': 'projectStore',
                    './property-codec': 'propertyCodec',
                    './replay-options': 'replayOptions',
                    './resource-lifecycle': 'resourceLifecycle',
                    './transcript-recording': 'transcriptRecording',
                    './transcript-store': 'transcriptStore'
                }),
                privateRoots: [ 'childProcess', 'workerPoolWorker' ]
            }
        },
        {
            name: 'baselines',
            description: 'Shared Overkill baseline models and performance adapter contracts.',
            roots: {
                benchmarkEvidence: moduleRoot('packages/baselines/benchmark-evidence.entry-point'),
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
                calibration: moduleRoot('packages/bench/calibration.entry-point')
            },
            packageInterface: {
                modules: packageModules({ '.': 'main', './calibration': 'calibration' })
            },
            bundlePeerDependencies: [
                '@overkill-dev/engine',
                '@overkill-dev/resources',
                '@overkill-dev/baselines',
                '@overkill-dev/run'
            ]
        },
        {
            name: 'type-test',
            description: 'Original-source type assertions for Overkill.',
            packageInterface: { modules: packageModules({ '.': 'main' }) },
            bundlePeerDependencies: [ '@overkill-dev/engine', '@overkill-dev/resources' ]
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
            description: browserPackageDescription,
            roots: {
                inPage: moduleRoot('packages/browser/in-page.entry-point'),
                main: moduleRoot('packages/browser/browser.entry-point'),
                playwright: moduleRoot('packages/browser/playwright.entry-point')
            },
            packageInterface: {
                modules: packageModules({ '.': 'main', './in-page': 'inPage', './playwright': 'playwright' })
            },
            mainPackageManifest: {
                ...rootPackageJson,
                peerDependencies: { playwright: '^1.66.0', 'playwright-core': '^1.66.0' }
            },
            additionalPackageManifestAttributes: {
                ...packageMetadata,
                description: browserPackageDescription,
                peerDependenciesMeta: { playwright: { optional: true } }
            },
            bundlePeerDependencies: [ '@overkill-dev/assert', '@overkill-dev/engine', '@overkill-dev/resources' ]
        },
        {
            name: 'property',
            description: 'Generator-driven property test authoring for Overkill.',
            packageInterface: { modules: packageModules({ '.': 'main' }) },
            bundlePeerDependencies: [ '@overkill-dev/engine', '@overkill-dev/resources', '@overkill-dev/run' ]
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
                inPage: moduleRoot('packages/test/in-page.entry-point'),
                main: moduleRoot('packages/test/test.entry-point'),
                overkill: { javaScript: 'packages/test/overkill.entry-point.js' },
                property: moduleRoot('packages/test/property.entry-point'),
                reporters: moduleRoot('packages/test/reporters.entry-point'),
                resources: moduleRoot('packages/test/resources.entry-point'),
                resourcesInPage: moduleRoot('packages/test/resources-in-page.entry-point'),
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
                    './in-page': 'inPage',
                    './property': 'property',
                    './reporters': 'reporters',
                    './resources': 'resources',
                    './resources/in-page': 'resourcesInPage',
                    './simulation': 'simulation'
                }),
                executables: [
                    {
                        name: 'overkill',
                        root: 'overkill'
                    }
                ]
            }
        },
        defineEngineAdapterPackage('reporter-line', 'Human-readable Overkill line reporter family.'),
        {
            name: 'reporter-brief',
            description: 'Token-conscious Overkill managed stdout reporter.',
            bundlePeerDependencies: [ '@overkill-dev/engine', '@overkill-dev/reporter-line' ]
        },
        {
            name: 'reporter-dot',
            description: 'Compact Overkill dot progress reporter.',
            bundlePeerDependencies: [ '@overkill-dev/engine', '@overkill-dev/reporter-line' ]
        },
        {
            name: 'reporter-benchmark-html',
            description: 'Interactive offline HTML reports for Overkill benchmarks.',
            bundlePeerDependencies: [
                '@overkill-dev/engine',
                '@overkill-dev/baselines',
                '@overkill-dev/reporter-line'
            ],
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
