import type { Rule } from 'eslint';
import type { TSESTree } from '@typescript-eslint/typescript-estree';
import { test } from '@overkill-dev/test';
import { getParserServices } from '@typescript-eslint/utils/eslint-utils';

import { createRoot, createTestPlan, execute } from '../../../packages/engine/engine.entry-point.ts';
import {
    defineTypeScriptRuleTests,
    type TypeScriptRuleParserOptions,
    type TypeScriptRuleServices
} from '../../../packages/eslint-test/eslint-test.entry-point.ts';
import { createTypeScriptRuleParser } from '../../../eslint-test/typescript-parser.ts';

import { verifyRuleSource } from '../../../eslint-test/managed-rule-parser.ts';

const ruleSource = 'import { run } from "./dependency"; run();';

function createProjectOptions(dependency: string): TypeScriptRuleParserOptions {
    return {
        cwd: import.meta.dirname,
        project: {
            configPath: 'tsconfig.json',
            files: {
                'tsconfig.json': JSON.stringify({
                    compilerOptions: { target: 'es2022', lib: [ 'es2015' ] },
                    files: [ 'sample.ts', 'dependency.ts' ]
                }),
                'sample.ts': '',
                'dependency.ts': dependency
            }
        }
    };
}

const typedOptions = createProjectOptions('export const value: number = 1; export const run = () => Promise.resolve(value);');
const numericOptions = createProjectOptions('export const run = () => 1;');

const rule: Rule.RuleModule = {
    meta: {
        type: 'problem',
        schema: [],
        fixable: 'code',
        messages: {
            abstractProperty: 'Abstract property.',
            assertion: 'Type assertion.',
            promise: 'Imported promise.',
            typeOperator: 'Keyof.',
            nodeMapping: 'Compiler node did not map back to the expression.',
            update: 'Increment.'
        }
    },
    create(context) {
        const services = getParserServices(
            context as unknown as Parameters<typeof getParserServices>[0],
            true
        ) as unknown as TypeScriptRuleServices;
        return {
            'TSAbstractPropertyDefinition > Identifier.key'(node: Rule.Node) {
                context.report({ node, messageId: 'abstractProperty' });
            },
            TSAsExpression() {
                const node = context.sourceCode.ast.body[0];
                if (services.program === null && node !== undefined) {
                    context.report({ node, messageId: 'assertion' });
                }
            },
            'TSTypeOperator[operator="keyof"]'(node: Rule.Node) {
                context.report({ node, messageId: 'typeOperator' });
            },
            'UpdateExpression[operator="++"]'(node: Rule.Node) {
                context.report({ node, messageId: 'update' });
            },
            ExpressionStatement(node) {
                if (services.program === null) {
                    return;
                }
                const checker = services.program.getTypeChecker();
                const expression = node.expression as TSESTree.Expression;
                const native = services.esTreeNodeToTSNodeMap.get(expression);
                const mapped = native === undefined ? undefined : services.tsNodeToESTreeNodeMap.get(native);
                if (mapped !== expression) {
                    context.report({ node, messageId: 'nodeMapping' });
                    return;
                }
                if (expression.type !== 'CallExpression') {
                    return;
                }
                const signature = services.getResolvedSignature(expression);
                if (signature !== undefined && checker.typeToString(checker.getReturnTypeOfSignature(signature)) === 'Promise<number>') {
                    context.report({
                        node,
                        messageId: 'promise',
                        fix(fixer) {
                            return fixer.replaceText(node, '"fixed";');
                        }
                    });
                }
            }
        };
    }
};

const ruleTests = await defineTypeScriptRuleTests({
    name: 'managed TypeScript rule parser',
    rule,
    configs: {
        syntax: { languageOptions: { parser: 'typescript', parserOptions: { cwd: import.meta.dirname, project: 'syntax' } } },
        typed: { languageOptions: { parser: 'typescript', parserOptions: typedOptions } }
    },
    defaultConfigs: [ 'syntax' ],
    valid: [
        { filename: 'sample.tsx', code: 'export const view = <div>Hello</div>;' },
        { filename: 'sample.ts', code: 'class Entry implements API.Value { constructor(public value: number) {} }' },
        { configs: [ 'typed' ], filename: 'sample.ts', code: '"text";' },
        {
            configs: [ 'typed' ],
            filename: 'sample.ts',
            code: ruleSource,
            languageOptions: { parser: 'typescript', parserOptions: numericOptions }
        },
        {
            configs: [ 'typed' ],
            filename: 'sample.ts',
            code: 'import { value } from "./dependency"; const identity = <T>(x: T) => x; identity(value);'
        }
    ],
    invalid: [
        {
            filename: 'sample.ts',
            code: 'abstract class Item { abstract value: number; }',
            errors: [ { messageId: 'abstractProperty', column: 32 } ]
        },
        { filename: 'sample.ts', code: '42 as number;', errors: [ { messageId: 'assertion', column: 1 } ] },
        {
            filename: 'sample.ts',
            code: 'type Keys = keyof { value: number }; let count = 0; count++;',
            errors: [ { messageId: 'typeOperator' }, { messageId: 'update' } ]
        },
        {
            configs: [ 'typed' ],
            filename: 'sample.ts',
            code: ruleSource,
            errors: [ { messageId: 'promise', column: 37 } ],
            output: 'import { run } from "./dependency"; "fixed";'
        }
    ]
});

export const testNode = test(
    'parses TypeScript and provides type information for virtual projects',
    async function (scope) {
        const plan = createTestPlan(createRoot({
            title: 'TypeScript rule examples',
            annotations: {},
            controls: {},
            children: [ ruleTests.examples() ]
        }));
        const result = await execute(plan);
        scope.assert.equal(result.summary.passed, 9);
        scope.assert.equal(result.summary.failed, 0);

        const messages = verifyRuleSource(
            'const value: = 3;',
            [ { files: [ '**/*.ts' ], languageOptions: { parser: createTypeScriptRuleParser(typedOptions) } } ],
            { filename: 'sample.ts' }
        );
        scope.assert.equal(messages.length, 1);
        scope.assert.equal(messages[0]?.fatal, true);
        scope.assert.equal(messages[0]?.message, 'Parsing error: Type expected.');
        scope.assert.equal(messages[0]?.column, 14);
        return scope.assert.collect();
    }
);
