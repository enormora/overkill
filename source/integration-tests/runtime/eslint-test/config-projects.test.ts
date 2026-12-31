import { table, suite, test } from '@overkill-dev/test';
import type { Linter } from 'eslint';

import { configDefinition, executeConfigNode, parserMessageFixture } from '../../../test-support/eslint-config.ts';
import { eslintTypeScriptParser } from '../../../test-support/eslint-typescript-parser.ts';
import { installLinkedPackage } from '../../../test-support/installed-package-fixture.ts';
import { executePropertyNode, propertyExecutionDefaults } from '../../../test-support/property-execution.ts';
import {
    componentParser,
    replaceNumberThenText,
    reportedTypeFixture,
    reportType,
    requireExpectedType,
    typeAwareConfig
} from '../../../test-support/type-aware-config.ts';
import { gen } from '../../../packages/property/property.entry-point.ts';
import { createTemporaryDirectoryResource, startResources } from '../../../packages/resources/resources.entry-point.ts';
import {
    defineConfigTests,
    loadTypeScriptProject,
    type ConfigInput,
    type TypeScriptProjectSources
} from '../../../packages/eslint-test/eslint-test.entry-point.ts';

const root = import.meta.dirname;
const compilerOptions = { strict: true, module: 'NodeNext', moduleResolution: 'NodeNext', lib: [ 'es2024' ] };

function typeScriptConfig(options: Readonly<Record<string, unknown>>): string {
    return JSON.stringify({ compilerOptions: { ...compilerOptions, types: [], ...options }, include: [ '**/*.ts' ] });
}

const virtualSources: TypeScriptProjectSources = {
    root,
    files: [],
    packages: [],
    virtualFiles: {
        'tsconfig.json': typeScriptConfig({}),
        'support.ts': 'export const count: number = 1;'
    }
};
const importedCount = 'import { count } from "./support.js";\nconst value = count;';

const lookupModes: readonly {
    readonly name: string;
    readonly filename: string;
    readonly parserOptions: Linter.ParserOptions;
}[] = [
    { name: 'projectService', filename: 'tsconfig.json', parserOptions: { projectService: true } },
    { name: 'nearest project', filename: 'tsconfig.json', parserOptions: { project: true } },
    { name: 'named project', filename: 'tsconfig.eslint.json', parserOptions: { project: './tsconfig.eslint.json' } },
    {
        name: 'several projects',
        filename: 'tsconfig.eslint.json',
        parserOptions: { project: [ './tsconfig.other.json', './tsconfig.eslint.json' ], tsconfigRootDir: root }
    },
    {
        name: 'default project',
        filename: 'tsconfig.default.json',
        parserOptions: {
            projectService: { allowDefaultProject: [ '*.ts' ], defaultProject: 'tsconfig.default.json' }
        }
    }
];

function companionInput(type: string): ConfigInput {
    return {
        filename: 'entry.ts',
        code: `import { count } from "./support.js";\nconst value = count; // expects ${type};`,
        files: { 'support.ts': `export declare const count: ${type};` }
    };
}

function strictnessInput(strict: boolean): ConfigInput {
    return {
        filename: 'entry.ts',
        code: `declare const count: string | null;\nconst value = count; // expects ${
            strict ? 'string | null' : 'string'
        };`,
        files: { 'tsconfig.json': typeScriptConfig({ strict }) }
    };
}

const missingCompanionInput: ConfigInput = {
    filename: 'entry.ts',
    code: 'import { extra } from "./extra.js";\nconst value = extra; // expects any;',
    files: {}
};
const addedCompanionInput: ConfigInput = {
    ...missingCompanionInput,
    code: missingCompanionInput.code.replace('any', 'symbol'),
    files: { 'extra.ts': 'export declare const extra: symbol;' }
};
const isolatedInputs = [
    companionInput('string'),
    strictnessInput(false),
    missingCompanionInput,
    companionInput('bigint'),
    addedCompanionInput,
    strictnessInput(true)
];

export const testNode = suite('type-aware config projects', [
    table({
        title: 'resolves companion types in memory',
        cases: lookupModes,
        caseTitle({ name }) {
            return name;
        },
        async test(scope) {
            const { filename, parserOptions } = scope.parameters;
            const project = await loadTypeScriptProject({
                ...virtualSources,
                virtualFiles: {
                    'tsconfig.other.json': '{"files":["other.ts"]}',
                    'other.ts': '',
                    'support.ts': 'export const count: number = 1;',
                    [filename]: typeScriptConfig({})
                }
            });
            const definitions = defineConfigTests({
                ...configDefinition(typeAwareConfig(parserOptions, reportType)),
                project,
                fixtures: [ reportedTypeFixture(importedCount, 'number') ]
            });
            const result = await executeConfigNode(definitions.fixtures());
            scope.assert.equal(result.summary.passed, 1);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'gives every generated input its own files',
        cases: [ { projectService: true }, { project: './tsconfig.json' } ],
        caseTitle(parserOptions) {
            return Object.keys(parserOptions).join(' ');
        },
        async test(scope) {
            const definitions = defineConfigTests({
                ...configDefinition(typeAwareConfig(scope.parameters, requireExpectedType)),
                generation: [ {
                    title: 'isolated files',
                    configs: 'all',
                    project: await loadTypeScriptProject(virtualSources),
                    generator: {
                        kind: 'custom',
                        input: gen.integer({ min: 0, max: isolatedInputs.length - 1 }).map(function input(index) {
                            return isolatedInputs[index] ?? missingCompanionInput;
                        })
                    },
                    contracts: [ { kind: 'crash-freedom' } ]
                } ]
            });
            const result = await executePropertyNode(definitions.properties(), {
                ...propertyExecutionDefaults,
                policy: { ...propertyExecutionDefaults.policy, newTrials: 20 }
            });
            scope.assert.equal(result.summary.passed, 1);
            return scope.assert.collect();
        }
    }),
    test('reads named files and installed packages from disk', async function (scope) {
        await using resources = await startResources({
            resources: { directory: createTemporaryDirectoryResource('config-project') },
            signal: scope.signal
        });
        const appRoot = await installLinkedPackage(resources.context.directory.path, typeScriptConfig({}));
        const definitions = defineConfigTests({
            ...configDefinition(typeAwareConfig({ projectService: true }, reportType)),
            project: await loadTypeScriptProject({
                root: appRoot,
                files: [ 'tsconfig.json' ],
                packages: [ 'typed-package' ],
                virtualFiles: {}
            }),
            fixtures: [
                reportedTypeFixture("import { value } from 'typed-package';\nconst copy = value;", 'bigint')
            ]
        });
        const result = await executeConfigNode(definitions.fixtures());
        scope.assert.equal(result.summary.passed, 1);
        return scope.assert.collect();
    }),
    test('includes the dependencies of installed type packages', async function (scope) {
        const definitions = defineConfigTests({
            ...configDefinition(typeAwareConfig({ projectService: true }, reportType)),
            project: await loadTypeScriptProject({
                root,
                files: [],
                packages: [ '@types/node' ],
                virtualFiles: { 'tsconfig.json': typeScriptConfig({ types: [ 'node' ] }) }
            }),
            fixtures: [
                reportedTypeFixture(
                    "import { readFileSync } from 'node:fs';\nconst text = readFileSync('x', 'utf8');",
                    'string'
                )
            ]
        });
        const result = await executeConfigNode(definitions.fixtures());
        scope.assert.equal(result.summary.passed, 1);
        return scope.assert.collect();
    }),
    table({
        title: 'updates types between autofix passes',
        cases: [ { projectService: true }, { project: './tsconfig.json' } ],
        caseTitle(parserOptions) {
            return Object.keys(parserOptions).join(' ');
        },
        async test(scope) {
            const definitions = defineConfigTests({
                ...configDefinition(typeAwareConfig(scope.parameters, replaceNumberThenText)),
                project: await loadTypeScriptProject(virtualSources),
                fixtures: [ {
                    title: 'passes',
                    configs: 'all',
                    source: { kind: 'inline', filename: 'entry.ts', code: 'let value = 1;' },
                    expect: {
                        kind: 'fix',
                        diagnostics: {
                            kind: 'messages',
                            rules: 'all',
                            expected: [ { message: 'Replace the number.' } ]
                        },
                        output: { kind: 'text', text: 'let value = true;' }
                    }
                } ]
            });
            const result = await executeConfigNode(definitions.fixtures());
            scope.assert.equal(result.summary.passed, 1);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'binds TypeScript parsers nested in another parser',
        cases: [
            { title: 'direct parser', parser: eslintTypeScriptParser, lookup: { projectService: true } },
            { title: 'parser by language', parser: { ts: eslintTypeScriptParser }, lookup: { projectService: true } },
            { title: 'named project', parser: eslintTypeScriptParser, lookup: { project: './tsconfig.json' } }
        ],
        caseTitle({ title }) {
            return title;
        },
        async test(scope) {
            const { lookup, parser } = scope.parameters;
            const definitions = defineConfigTests({
                ...configDefinition(
                    typeAwareConfig({}, reportType).map(function useComponentParser(config): Linter.Config {
                        return {
                            ...config,
                            languageOptions: {
                                parser: componentParser,
                                parserOptions: { ...lookup, parser, extraFileExtensions: [ '.component' ] }
                            }
                        };
                    })
                ),
                project: await loadTypeScriptProject({
                    ...virtualSources,
                    virtualFiles: {
                        ...virtualSources.virtualFiles,
                        'tsconfig.json': JSON.stringify({
                            compilerOptions: { ...compilerOptions, types: [] },
                            include: [ '**/*.ts', '**/*.component' ]
                        })
                    }
                }),
                fixtures: [ {
                    ...reportedTypeFixture(importedCount, 'number'),
                    source: { kind: 'inline', filename: 'entry.component', code: importedCount }
                } ]
            });
            const result = await executeConfigNode(definitions.fixtures());
            scope.assert.equal(result.summary.passed, 1);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'explains unusable type lookups',
        cases: [
            {
                parserOptions: { project: './tsconfig.*.json' },
                message: 'Name each parserOptions.project file exactly. Globs are not supported.'
            },
            {
                parserOptions: { project: './tsconfig.missing.json' },
                message:
                    'Name <project>/tsconfig.missing.json in the files or virtualFiles of loadTypeScriptProject(...).'
            },
            {
                parserOptions: { projectService: true },
                message: 'entry.ts is not included in any loaded tsconfig.json.'
            }
        ],
        caseTitle({ parserOptions }) {
            return JSON.stringify(parserOptions);
        },
        async test(scope) {
            const { parserOptions, message } = scope.parameters;
            const definitions = defineConfigTests({
                ...configDefinition(typeAwareConfig(parserOptions, reportType)),
                project: await loadTypeScriptProject({
                    ...virtualSources,
                    virtualFiles: { 'tsconfig.json': '{"files":["other.ts"]}', 'other.ts': '' }
                }),
                fixtures: [ parserMessageFixture('entry.ts', message) ]
            });
            const result = await executeConfigNode(definitions.fixtures());
            scope.assert.equal(result.summary.passed, 1);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'rejects sources that cannot be loaded',
        cases: [
            { sources: { root: 'relative' }, message: 'TypeScript project roots must be absolute.' },
            { sources: { files: [ 'missing.ts' ] }, message: 'Project file missing.ts could not be read.' },
            {
                sources: { packages: [ 'missing-package' ] },
                message: `Package missing-package is not installed for ${root}.`
            },
            {
                sources: { virtualFiles: { 'tsconfig.json': '{"compilerOptions":{"module":"unknown"}}' } },
                message: /tsconfig\.json: Argument for '--module' option must be/u
            },
            {
                sources: { virtualFiles: { 'tsconfig.json': '{"extends":"./missing.json"}' } },
                message: /missing\.json/u
            }
        ],
        caseTitle({ sources }) {
            return JSON.stringify(sources);
        },
        async test(scope) {
            const { sources, message } = scope.parameters;
            await scope.assert.rejects(async function loadInvalidSources() {
                await loadTypeScriptProject({ ...virtualSources, ...sources });
            }, { message });
            return scope.assert.collect();
        }
    }),
    test('rejects copies of loaded projects', async function (scope) {
        const project = await loadTypeScriptProject(virtualSources);
        scope.assert.throws(function defineCopiedProject() {
            defineConfigTests({ ...configDefinition([]), project: { ...project } });
        }, { message: 'TypeScript projects must come from loadTypeScriptProject(...).' });
        return scope.assert.collect();
    })
]);
