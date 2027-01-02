import lockfile from './package-lock.json' with { type: 'json' };

for (const name of [ '@overkill-dev/test', '@overkill-dev/type-test' ]) {
    const dependency = lockfile.packages[`node_modules/${name}`];
    if (!dependency?.integrity || !dependency.resolved?.startsWith(`https://registry.npmjs.org/${name}/-/`)) {
        throw new Error(`Install ${name} from the npm registry and commit the updated lockfile.`);
    }
}

const configFiles = [
    String.raw`^dependency-cruiser\.(in-page\.)?config\.js$`,
    String.raw`^eslint\.config\.js$`,
    String.raw`^overkill\.config\.ts$`,
    String.raw`^packtory\.config\.js$`
];

const entryPointFiles = [
    String.raw`^source/test-support/performance/render-performance-report\.entry-point\.ts$`,
    String.raw`^source/packages/.+/.+\.entry-point\.ts$`,
    '^source/reporters/',
    String.raw`^source/run/(child-process|supervised-child)\.entry-point\.ts$`
];
const inPageEntryPoints = [
    String.raw`^source/packages/(browser|resources|test)/(resources-)?in-page\.entry-point\.ts$`
];
const platformNeutralEntryPoints = [
    String.raw`^source/packages/(assert/assert|doubles/doubles|test/assert)\.entry-point\.ts$`,
    String.raw`^source/packages/engine/(assertion-protocol|resource-binding|test-backbone)\.entry-point\.ts$`,
    String.raw`^source/packages/resources/(attachment-context|resource-composition)\.entry-point\.ts$`,
    String.raw`^source/packages/run/(resource-lifecycle|transcript-recording)\.entry-point\.ts$`,
    String.raw`^source/packages/simulation/transcript\.entry-point\.ts$`
];
const entryPointsWithoutTestExecution = [
    String.raw`^source/packages/baselines/execution-context\.entry-point\.ts$`,
    String.raw`^source/packages/bench/(module-import|process-node-probe)\.entry-point\.ts$`,
    '^source/packages/(eslint-plugin|output-renderer-github-actions|reporter-benchmark-html)/',
    String.raw`^source/packages/run/(benchmark-calibration|config|filters)\.entry-point\.ts$`,
    String.raw`^source/packages/simulation/simulation\.entry-point\.ts$`,
    String.raw`^source/packages/test/(config|simulation)\.entry-point\.ts$`,
    String.raw`^source/packages/type-test/compiler-process\.entry-point\.ts$`
];
const testSupportFiles = [ '^source/test-support/', '^source/integration-tests/[^/]+/support/' ];
const testFiles = [ String.raw`\.(test|type-test)\.ts$` ];
const testFixtureFiles = [ '^source/integration-tests/runtime/fixtures/' ];
const excludedFiles = [ String.raw`^(\./)?target/`, ...testFixtureFiles ];
const commandLineLazyModuleBoundaries = [
    '^source/packages/reporter-(dot|line)/',
    '^source/reporters/',
    '^source/.*/baseline',
    '^source/.*/bench',
    '^source/.*/benchmark',
    '^source/.*/coverage'
];
const testRootAuthoringFiles = [
    String.raw`^source/authoring/test-node-authoring\.ts$`,
    String.raw`^source/packages/test/authoring-input\.ts$`,
    String.raw`^source/packages/test/authoring-source-locations\.ts$`,
    String.raw`^source/packages/test/authoring-test-data\.ts$`,
    String.raw`^source/packages/test/harness-authoring\.ts$`,
    String.raw`^source/packages/test/interaction-transcript\.ts$`,
    String.raw`^source/packages/test/resource-attachment-boundary\.ts$`,
    String.raw`^source/packages/test/table-authoring\.ts$`,
    String.raw`^source/packages/test/test-authoring\.ts$`,
    String.raw`^source/packages/test/test\.entry-point\.ts$`
];
const testRootLazyModuleBoundaries = [
    '^source/linearizability/',
    '^source/packages/linearizability/',
    '^source/differential/',
    '^source/packages/differential/',
    '^source/model/',
    '^source/packages/model/',
    '^source/property/',
    '^source/packages/property/',
    '^source/config/',
    String.raw`^source/packages/test/(baselines|bench|config|overkill|property|reporters|resources)\.entry-point\.ts$`,
    String.raw`^source/packages/test/command-line-runner\.ts$`,
    '^source/packages/reporter-',
    '^source/packages/resources/',
    String.raw`^source/packages/run/(command-line|config|run)\.entry-point\.ts$`,
    '^source/reporters/',
    '^source/resources/',
    '^source/run/(command-line|command-line-command|command-line-runner|config)',
    '^source/run/(current-process-run-orchestrator|default-direct-reporter|default-run-engine|node-)',
    '^source/run/(process-usage|run-config|run-discovery|run-input|run-orchestrator|run-process-engine)',
    '^source/run/(run-selection|run-support|run-test|supervised)',
    '^source/.*/baseline',
    '^source/.*/bench',
    '^source/.*/benchmark',
    '^source/.*/coverage'
];

const ignoreFromOrphans = [ ...configFiles, ...entryPointFiles, ...testFiles, ...testSupportFiles ];

/**
@type {import('dependency-cruiser').IConfiguration}
*/
export default {
    forbidden: [
        {
            name: 'test-configuration-uses-published-overkill',
            severity: 'error',
            from: { path: String.raw`^overkill\.config\.ts$` },
            to: { path: '^source/' }
        },
        {
            name: 'production-does-not-import-test-support',
            severity: 'error',
            from: { path: '^source/', pathNot: [ ...testFiles, ...testSupportFiles ] },
            to: { path: testSupportFiles }
        },
        {
            name: 'eslint-testing-stays-optional',
            severity: 'error',
            from: {
                path: '^source/(engine|assertion-protocol|config|run|property|packages/(engine|run|test|property))/',
                pathNot: testFiles
            },
            to: { path: '^source/(eslint-test|packages/eslint-test)/' }
        },
        {
            name: 'linearizability-stays-optional',
            severity: 'error',
            from: {
                path: '^source/(engine|model|property|run|packages/(engine|model|property|run|test))/',
                pathNot: testFiles
            },
            to: { path: '^source/(linearizability|packages/linearizability)/' }
        },
        {
            name: 'browser-stays-optional',
            severity: 'error',
            from: {
                path: '^source/',
                pathNot: [ '^source/(browser|packages/browser)/', ...testFiles, ...testSupportFiles ]
            },
            to: { path: [ '^source/(browser|packages/browser)/', '^node_modules/playwright(-core)?/' ] }
        },
        {
            name: 'differential-stays-optional',
            severity: 'error',
            from: { path: '^source/(engine|property|packages/(engine|property|test))/', pathNot: testFiles },
            to: { path: '^source/(differential|packages/differential)/' }
        },
        {
            name: 'optional-type-test-boundary',
            severity: 'error',
            from: { path: '^source/(engine|config|run|packages/(engine|run|test))/', pathNot: testFiles },
            to: { path: '^source/packages/type-test/' }
        },
        {
            name: 'checker-dependencies-stay-optional',
            severity: 'error',
            from: {
                path: '^source/(assertion-protocol|engine|config|run|packages/(engine|run|test))/',
                pathNot: testFiles
            },
            to: { path: '(^|node_modules/)typescript(/|$)' }
        },
        {
            name: 'config-does-not-import-orchestration',
            severity: 'error',
            from: { path: '^source/config/', pathNot: testFiles },
            to: { path: '^source/run/' }
        },
        {
            name: 'no-circular',
            severity: 'error',
            from: {},
            to: {
                circular: true
            }
        },
        {
            name: 'no-orphans',
            severity: 'error',
            from: {
                orphan: true,
                pathNot: ignoreFromOrphans
            },
            to: {}
        },
        {
            name: 'no-internal-orphans',
            severity: 'error',
            from: {
                pathNot: []
            },
            module: {
                numberOfDependentsLessThan: 1,
                pathNot: ignoreFromOrphans
            }
        },
        {
            name: 'no-internal-but-tested-orphans',
            severity: 'error',
            from: {
                pathNot: testFiles
            },
            module: {
                numberOfDependentsLessThan: 1,
                pathNot: [
                    ...ignoreFromOrphans,
                    String.raw`.*(?<!\.(ts|js))$`,
                    '^node_modules/',
                    ...excludedFiles
                ]
            }
        },
        {
            name: 'no-deprecated-npm',
            severity: 'error',
            from: {},
            to: {
                dependencyTypes: [ 'deprecated' ]
            }
        },
        {
            name: 'no-duplicate-dep-types',
            severity: 'error',
            from: {},
            to: {
                dependencyTypes: [ 'npm' ],
                dependencyTypesNot: [ 'type-only' ],
                moreThanOneDependencyType: true
            }
        },
        {
            name: 'not-to-dev-dep',
            severity: 'error',
            from: {
                path: '^source/',
                pathNot: [ ...testFiles, ...testSupportFiles ]
            },
            to: {
                dependencyTypes: [ 'npm-dev' ],
                moreThanOneDependencyType: false,
                pathNot: [ '^node_modules/@types/', String.raw`\.d\.ts$` ]
            }
        },
        {
            name: 'no-non-package-json',
            severity: 'error',
            from: {},
            to: {
                dependencyTypes: [ 'npm-no-pkg', 'npm-unknown' ]
            }
        },
        {
            name: 'not-test-file-import',
            severity: 'error',
            from: {
                pathNot: [ ...testFiles, ...testSupportFiles ]
            },
            to: {
                path: testFiles
            }
        },
        {
            name: 'command-line-runner-keeps-lazy-command-boundaries',
            severity: 'error',
            from: {
                path: String.raw`^source/run/command-line-runner\.ts$`
            },
            to: {
                dependencyTypesNot: [ 'type-only' ],
                dynamic: false,
                path: commandLineLazyModuleBoundaries
            }
        },
        {
            name: 'test-root-keeps-authoring-import-boundary',
            severity: 'error',
            from: {
                path: testRootAuthoringFiles
            },
            to: {
                dependencyTypesNot: [ 'type-only' ],
                dynamic: false,
                path: testRootLazyModuleBoundaries
            }
        }
    ],
    required: [
        {
            name: 'host-entry-points-install-the-node-platform',
            severity: 'error',
            module: {
                path: [
                    String.raw`^source/packages/.+\.entry-point\.ts$`,
                    String.raw`^source/run/(child-process|worker-pool-bootstrap)\.entry-point\.ts$`
                ],
                pathNot: [ ...inPageEntryPoints, ...platformNeutralEntryPoints, ...entryPointsWithoutTestExecution ]
            },
            to: { path: String.raw`^source/platform/install-node-platform\.ts$`, reachable: true }
        },
        {
            name: 'authoring-entry-points-install-the-node-platform-before-any-lazy-import',
            severity: 'error',
            module: { path: String.raw`^source/packages/test/(compatibility|test)\.entry-point\.ts$` },
            to: { path: String.raw`^source/platform/install-node-platform\.ts$` }
        }
    ],
    options: {
        doNotFollow: {
            path: 'node_modules|target/',
            dependencyTypes: [ 'npm', 'npm-dev', 'npm-optional', 'npm-peer', 'npm-bundled', 'npm-no-pkg' ]
        },
        exclude: {
            path: excludedFiles
        },
        moduleSystems: [ 'cjs', 'es6', 'tsd' ],
        tsPreCompilationDeps: true,
        tsConfig: {
            fileName: 'tsconfig.json'
        },
        preserveSymlinks: false,
        combinedDependencies: true,
        reporterOptions: {
            dot: {
                collapsePattern: 'node_modules/[^/]+'
            }
        }
    }
};
