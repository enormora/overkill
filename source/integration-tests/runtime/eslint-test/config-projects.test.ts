import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { table, suite, test } from '@overkill-dev/test';

import { ESLintUtils } from '@typescript-eslint/utils';
import { eslintTypeScriptParser as parser } from '../../../test-support/eslint-typescript-parser.ts';

import { configDefinition, emptyConfigProject, executeConfigNode } from '../../../test-support/eslint-config.ts';
import { executePropertyNode, integrationPropertyExecutionDefaults } from '../../../test-support/property-execution.ts';
import { nativeRule } from '../../../eslint-test/rule-implementation.ts';
import { gen } from '../../../packages/property/property.entry-point.ts';
import { defineConfigTests, type ConfigInput } from '../../../packages/eslint-test/eslint-test.entry-point.ts';

const typedRule = ESLintUtils.RuleCreator.withoutDocs({
    defaultOptions: [],
    meta: { type: 'problem', schema: [], messages: { typed: 'typed' } },
    create(context) {
        const services = ESLintUtils.getParserServices(context);
        const checker = services.program.getTypeChecker();
        return {
            VariableDeclarator(node) {
                const type = checker.typeToString(services.getTypeAtLocation(node.id));
                if (type !== 'number') {
                    throw new Error(`Expected a number from the generated companion: ${type}`);
                }
            }
        };
    }
});

const malformedFilename = 'Project filenames must be nonempty relative paths using forward slashes.';
const escapingFilename = 'Project filenames must stay inside the project root.';
const reservedFilename = 'Project file paths must be unique and must not declare node_modules.';

export const testNode = suite('config project contexts', [
    test('uses generated source and companion files in a real TypeScript project', async function (scope) {
        const roots: string[] = [];
        const definitions = defineConfigTests({
            ...configDefinition([]),
            configs: {
                basic(context) {
                    roots.push(context.root);
                    return [ {
                        files: [ '**/*.ts' ],
                        languageOptions: {
                            parser,
                            parserOptions: {
                                project: './tsconfig.json',
                                tsconfigRootDir: context.root,
                                disallowAutomaticSingleRunInference: true
                            }
                        },
                        plugins: { typed: { rules: { rule: nativeRule(typedRule) } } },
                        rules: { 'typed/rule': 'error' }
                    } ];
                }
            },
            generation: [ {
                title: 'typed',
                configs: 'all',
                project: {
                    ...emptyConfigProject,
                    files: {
                        'tsconfig.json':
                            '{"compilerOptions":{"strict":true,"module":"NodeNext","moduleResolution":"NodeNext"},"include":["*.ts"]}'
                    }
                },
                generator: {
                    kind: 'custom',
                    input: gen.constant(null).map(function input(): ConfigInput {
                        return {
                            filename: 'entry.ts',
                            code: 'import { count } from "./support.js";\nconst value = count;',
                            files: { 'support.ts': 'export const count: number = 1;' }
                        };
                    })
                },
                contracts: [ { kind: 'crash-freedom' } ]
            } ]
        });
        const result = await executePropertyNode(definitions.properties(), {
            ...integrationPropertyExecutionDefaults,
            policy: { ...integrationPropertyExecutionDefaults.policy, newTrials: 1 }
        });
        scope.assert.equal(result.summary.passed, 1);
        for (const root of roots) {
            await scope.assert.rejects(async function removed() {
                await access(root);
            }, { code: 'ENOENT' });
        }
        return scope.assert.collect();
    }),
    test('reads existing projects without altering authored files', async function (scope) {
        const root = process.cwd();
        const filename = 'package.json';
        const before = await readFile(path.join(root, filename), 'utf8');
        const definitions = defineConfigTests({
            ...configDefinition([ {
                files: [ '**/*.json' ],
                processor: {
                    preprocess() {
                        return [ '' ];
                    },
                    postprocess(messages) {
                        return messages.flat();
                    }
                }
            } ]),
            project: { kind: 'existing', root },
            fixtures: [
                {
                    title: 'existing',
                    configs: 'all',
                    source: { kind: 'file', filename },
                    expect: { kind: 'lint', diagnostics: { kind: 'clean' } }
                }
            ]
        });
        const result1 = await executeConfigNode(definitions.fixtures());
        scope.assert.equal(result1.summary.passed, 1);
        scope.assert.equal(await readFile(path.join(root, filename), 'utf8'), before);
        return scope.assert.collect();
    }),
    table({
        title: 'rejects unsafe project filenames',
        cases: [
            { value: '/absolute.js', message: malformedFilename },
            { value: '../escape.js', message: escapingFilename },
            { value: 'a/../../escape.js', message: escapingFilename },
            { value: String.raw`a\b.js`, message: malformedFilename },
            { value: '', message: malformedFilename }
        ],
        caseTitle({ value }) {
            return JSON.stringify(value);
        },
        test(scope) {
            const { value, message } = scope.parameters;

            scope.assert.throws(function invalid() {
                defineConfigTests({
                    ...configDefinition([]),
                    project: { ...emptyConfigProject, files: { [value]: '' } }
                });
            }, { message });
            return scope.assert.collect();
        }
    }),
    table({
        title: 'rejects conflicting project files',
        cases: [
            { files: { a: '', 'a/b.js': '' }, message: 'Project files must not conflict with directories.' },
            { files: { 'same.js': '', './same.js': '' }, message: reservedFilename },
            { files: { 'node_modules/file.js': '' }, message: reservedFilename },
            { files: { 'NODE_MODULES/file.js': '' }, message: reservedFilename }
        ],
        caseTitle({ files }) {
            return JSON.stringify(files);
        },
        test(scope) {
            const { files, message } = scope.parameters;

            scope.assert.throws(function invalid() {
                defineConfigTests({
                    ...configDefinition([]),
                    project: { ...emptyConfigProject, files }
                });
            }, { message });
            return scope.assert.collect();
        }
    })
]);
