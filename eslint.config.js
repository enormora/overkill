import { baseConfig } from '@enormora/eslint-config-base';
import { browserConfig } from '@enormora/eslint-config-browser';
import { nodeConfig, nodeConfigFileConfig, nodeEntryPointFileConfig } from '@enormora/eslint-config-node';
import { overkillConfig, overkillMicrotestConfig } from '@enormora/eslint-config-overkill';
import { testSupportConfig } from '@enormora/eslint-config-test-base';
import { typescriptConfig } from '@enormora/eslint-config-typescript';
import { publishedAuthorNames } from './source/eslint-plugin/published-author-names.ts';
import { publishedTestRoot } from './source/eslint-plugin/published-test-root.ts';
import { typeQueryUses } from './source/eslint-plugin/type-query-uses.ts';

const frameworkScopeNames = [
    'TestScope',
    'ParameterizedTestScope',
    'TestScopeAssertContext',
    'TestRandom',
    'TestBody',
    'ThrowingTestScope',
    'ThrowingTestBody'
]
    .join('|');

const publicModuleImports = [
    '../packages/*/*.entry-point.ts',
    '../../packages/*/*.entry-point.ts',
    '../../../packages/*/*.entry-point.ts',
    '../../../../packages/*/*.entry-point.ts',
    '../../../../../packages/*/*.entry-point.ts',
    './run-result.ts',
    '../engine/run-result.ts',
    '../../engine/run-result.ts',
    '../../../engine/run-result.ts',
    '../../../../engine/run-result.ts',
    '../../../../../engine/run-result.ts'
];

const hostGlobals = [ 'Buffer', 'process' ].map(function forbidInPage(name) {
    return { name, message: 'Browser pages load this module. Use a web platform feature or the platform adapter.' };
});

const requireNamedTypeImports = {
    selector: 'TSImportType:not(TSTypeQuery > TSImportType), TSImportType[qualifier.type]',
    message: 'Import named types at the top level. Use a module type query for the entire module surface.'
};

export default [
    {
        ignores: [
            'source/integration-tests/runtime/fixtures/**/*.test.ts',
            'target/**/*'
        ]
    },
    ...baseConfig,
    {
        ...nodeConfig,
        files: [ [ '**/*.{js,cjs,mjs,ts,cts,mts}', '!source/reporters/benchmark-html-browser.entry-point.ts' ] ]
    },
    {
        ...browserConfig,
        files: [ 'source/reporters/benchmark-html-browser.entry-point.ts' ]
    },
    {
        ...typescriptConfig,
        files: [ '**/*.ts' ],
        languageOptions: {
            ...typescriptConfig.languageOptions,
            parserOptions: {
                ...typescriptConfig.languageOptions.parserOptions,
                projectService: false,
                project: './source/tsconfig.eslint.json',
                tsconfigRootDir: import.meta.dirname
            }
        },
        rules: {
            ...typescriptConfig.rules,
            '@typescript-eslint/consistent-type-imports': [
                'error',
                { prefer: 'type-imports', fixStyle: 'inline-type-imports', disallowTypeAnnotations: false }
            ],
            'no-restricted-syntax': [ 'error', requireNamedTypeImports ]
        }
    },
    {
        files: [ 'source/reporters/benchmark-html-browser.entry-point.ts' ],
        languageOptions: { parserOptions: { project: './source/tsconfig.eslint-browser.json' } }
    },
    {
        ...testSupportConfig,
        files: [ 'source/test-support/**/*.ts', 'source/integration-tests/*/support/**/*.ts' ]
    },
    {
        ...overkillConfig,
        files: [ 'source/integration-tests/**/*.test.ts', 'source/**/*.type-test.ts' ]
    },
    {
        ...overkillMicrotestConfig,
        files: [ 'source/**/*.test.ts' ],
        ignores: [ 'source/integration-tests/**' ]
    },
    {
        plugins: {
            'overkill-repository': {
                rules: {
                    'published-author-names': publishedAuthorNames,
                    'published-test-root': publishedTestRoot,
                    'type-query-uses': typeQueryUses
                }
            }
        }
    },
    {
        files: [ 'source/**/*.test.ts', 'source/**/*.type-test.ts' ],
        rules: {
            'overkill-repository/published-test-root': 'error',
            'overkill-repository/published-author-names': 'error'
        }
    },
    {
        files: [ 'source/**/*.ts' ],
        rules: { 'no-barrel-files/prefer-source-imports': [ 'error', { ignore: publicModuleImports } ] }
    },
    {
        files: [ 'source/packages/**/*.ts' ],
        rules: {
            'no-barrel-files/prefer-source-imports': [
                'error',
                { ignore: [ ...publicModuleImports, './*.entry-point.ts', '../*/*.entry-point.ts' ] }
            ]
        }
    },
    {
        files: [ 'source/**/*.type-test.ts' ],
        rules: {
            'overkill-repository/type-query-uses': 'error',
            '@typescript-eslint/no-restricted-imports': [ 'error', {
                patterns: [ {
                    regex: String.raw`^\..*/type-test\.entry-point\.[jt]s$`,
                    importNames: [ 'types' ],
                    allowTypeImports: true,
                    message: 'Import the type assertion author from @overkill-dev/type-test.'
                } ]
            } ]
        }
    },
    {
        files: [ 'source/test-support/**/*.ts', 'source/integration-tests/*/support/**/*.ts' ],
        ignores: [ '**/*.test.ts', '**/*.type-test.ts' ],
        rules: { 'overkill-repository/published-author-names': [ 'error', 'support' ] }
    },
    {
        files: [ 'source/**/*.test.ts', 'source/test-support/**/*.ts', 'source/integration-tests/*/support/**/*.ts' ],
        ignores: [ '**/*.type-test.ts' ],
        rules: {
            'no-restricted-syntax': [ 'error', requireNamedTypeImports, {
                selector: [
                    'ImportDeclaration[source.value=/^[.]/]',
                    `ImportSpecifier[imported.name=/^(${frameworkScopeNames})$/]`
                ]
                    .join(' > '),
                message: 'Import test framework types from @overkill-dev/test or its compatibility subpath.'
            }, {
                selector: `TSQualifiedName[right.name=/^(${frameworkScopeNames})$/]`,
                message: 'Use named test framework type imports from @overkill-dev/test.'
            }, {
                selector: 'FunctionDeclaration > Identifier[typeAnnotation.typeAnnotation.typeName.name="TestScope"]',
                message: 'Use native assertions, macros, or tables instead of passing a full test scope to a helper.'
            } ]
        }
    },
    {
        files: [ 'source/**/*.ts' ],
        ignores: [ '**/*.test.ts', '**/*.type-test.ts', 'source/test-support/**' ],
        rules: {
            '@typescript-eslint/no-restricted-imports': [ 'error', {
                paths: [
                    {
                        name: '@enormora/clock',
                        importNames: [ 'createDeterministicClock', 'DeterministicClock' ],
                        message: 'Use createClock() outside tests and test-support files.'
                    },
                    {
                        name: '@enormora/clock/deterministic-clock',
                        message: 'Use a real clock outside tests and test-support files.'
                    }
                ]
            } ]
        }
    },
    {
        files: [
            'source/{assert,assertion-protocol,authoring,compare,diff,doubles,transcript}/**/*.ts',
            'source/{in-page,test-backbone}/**/*.ts',
            'source/packages/{browser,resources,test}/*in-page.entry-point.ts',
            'source/platform/{install-page-,page-,}platform.ts',
            'source/platform/page-*.ts',
            'source/resources/**/*.ts'
        ],
        ignores: [
            '**/*.test.ts',
            '**/*.type-test.ts',
            'source/resources/local-http-transcript-observer.ts',
            'source/resources/local-process-output.ts',
            'source/resources/local-process-service-resource.ts'
        ],
        rules: {
            'no-restricted-globals': [ 'error', ...hostGlobals ]
        }
    },
    {
        ...nodeConfigFileConfig,
        files: [
            'dependency-cruiser.config.js',
            'dependency-cruiser.in-page.config.js',
            'eslint.config.js',
            'overkill.config.ts'
        ]
    },
    {
        ...nodeEntryPointFileConfig,
        files: [ 'packtory.config.js' ],
        rules: {
            ...nodeConfigFileConfig.rules,
            ...nodeEntryPointFileConfig.rules
        }
    },
    {
        ...nodeEntryPointFileConfig,
        files: [ 'source/packages/**/*.entry-point.ts' ],
        rules: {
            ...nodeEntryPointFileConfig.rules,
            'no-barrel-files/no-barrel-files': 'off'
        }
    }
];
