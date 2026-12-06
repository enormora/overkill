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
            }, { message: /ENOENT/u });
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
        cases: [ '/absolute.js', '../escape.js', 'a/../../escape.js', String.raw`a\b.js`, '' ],
        caseTitle(value) {
            return JSON.stringify(value);
        },
        test(scope) {
            const value = scope.parameters;

            scope.assert.throws(function invalid() {
                defineConfigTests({
                    ...configDefinition([]),
                    project: { ...emptyConfigProject, files: { [value]: '' } }
                });
            }, { message: /Project filenames/u });
            return scope.assert.collect();
        }
    }),
    table({
        title: 'rejects conflicting project files',
        cases: [
            { a: '', 'a/b.js': '' },
            { 'same.js': '', './same.js': '' },
            { 'node_modules/file.js': '' },
            { 'NODE_MODULES/file.js': '' }
        ],
        caseTitle(value) {
            return JSON.stringify(value);
        },
        test(scope) {
            const value = scope.parameters;

            scope.assert.throws(function invalid() {
                defineConfigTests({
                    ...configDefinition([]),
                    project: { ...emptyConfigProject, files: value }
                });
            }, { message: /Project file/u });
            return scope.assert.collect();
        }
    })
]);
