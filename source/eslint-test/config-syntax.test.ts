import { suite, table, test } from '@overkill-dev/test';
import type { Linter } from 'eslint';
import { eslintTypeScriptParser } from '../test-support/eslint-typescript-parser.ts';
import { configDefinition, emptyConfigProject } from '../test-support/eslint-config.ts';
import { executePropertyNode, propertyExecutionDefaults } from '../test-support/property-execution.ts';
import { defineConfigTests } from '../packages/eslint-test/eslint-test.entry-point.ts';
import { gen } from '../packages/property/property.entry-point.ts';
import { createConfigExecution, runConfigSource, type ConfigLintMode } from './config-execution.ts';
import { registerTypeScriptProject } from './typescript-config-project.ts';

const projectWithoutTypes = registerTypeScriptProject('/project', {
    files: new Map(),
    withFiles(_files, run) {
        return run();
    },
    openPrograms() {
        throw new Error('Opened type information.');
    }
});
const typeAwareConfig: readonly Linter.Config[] = [ {
    files: [ '**/*.ts' ],
    languageOptions: { parser: eslintTypeScriptParser, parserOptions: { projectService: true } }
} ];
type SyntaxCase = {
    readonly title: string;
    readonly mode: ConfigLintMode;
    readonly code: string;
    readonly messages: readonly string[];
};
const syntaxCases: readonly SyntaxCase[] = [
    { title: 'accepts valid source', mode: 'parse', code: 'let value: number;', messages: [] },
    {
        title: 'rejects invalid source',
        mode: 'parse',
        code: 'let = ;',
        messages: [ 'Parsing error: Expression expected.' ]
    },
    {
        title: 'keeps type information for linting',
        mode: 'lint',
        code: 'let value: number;',
        messages: [ 'Parsing error: Opened type information.' ]
    }
];

type CountingParser = { readonly parser: Linter.Parser; readonly parsedSources: readonly string[]; };

function countingParser(): CountingParser {
    const parsedSources: string[] = [];
    return {
        parsedSources,
        parser: {
            parse(code) {
                parsedSources.push(code);
                return {
                    type: 'Program',
                    sourceType: 'module',
                    body: [],
                    comments: [],
                    tokens: [],
                    range: [ 0, code.length ],
                    loc: { start: { line: 1, column: 0 }, end: { line: 1, column: code.length } }
                };
            }
        }
    };
}

export const testNode = suite('config source syntax', [
    table({
        title: 'checks syntax of type-aware configs without type information',
        cases: syntaxCases,
        caseTitle({ title }) {
            return title;
        },
        test(scope) {
            const { mode, code, messages } = scope.parameters;
            const execution = createConfigExecution(projectWithoutTypes, typeAwareConfig);
            const result = runConfigSource(execution, { filename: 'entry.ts', code, files: {} }, mode);
            scope.assert.deepEqual(
                result.messages.map(function text({ message }) {
                    return message;
                }),
                messages
            );
            return scope.assert.collect();
        }
    }),
    test('checks the syntax of each generated source once before linting it', async function (scope) {
        const { parser, parsedSources } = countingParser();
        const definitions = defineConfigTests({
            ...configDefinition([ { languageOptions: { parser } } ]),
            generation: [ {
                title: 'generated',
                configs: 'all',
                project: emptyConfigProject,
                generator: {
                    kind: 'custom',
                    input: gen.constant(null).map(function input() {
                        return { filename: 'entry.js', code: 'value;', files: {} };
                    })
                },
                contracts: [ { kind: 'crash-freedom' } ]
            } ]
        });
        await executePropertyNode(definitions.properties(), {
            ...propertyExecutionDefaults,
            policy: { ...propertyExecutionDefaults.policy, newTrials: 1 }
        });
        scope.assert.deepEqual(parsedSources, [ 'value;', 'value;' ]);
        return scope.assert.collect();
    })
]);
