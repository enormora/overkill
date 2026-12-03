import type { Rule } from 'eslint';
import { test } from '@overkill-dev/test';
import { getParserServices } from '@typescript-eslint/utils/eslint-utils';

import { createRoot, createTestPlan, execute } from '../packages/engine/engine.entry-point.ts';
import { defineRuleTests } from '../packages/eslint-test/eslint-test.entry-point.ts';
import {
    createTypeScriptRuleParser,
    type TypeScriptRuleServices
} from '../packages/eslint-test/typescript.entry-point.ts';

import { verifyRuleSource } from './managed-rule-parser.ts';

const syntaxParser = createTypeScriptRuleParser({ cwd: import.meta.dirname, project: 'syntax' });
const typedParser = createTypeScriptRuleParser({
    cwd: import.meta.dirname,
    project: {
        configPath: 'tsconfig.json',
        files: {
            'tsconfig.json': '{"compilerOptions":{"target":"es2022"},"files":["sample.ts","dependency.ts"]}',
            'sample.ts': '',
            'dependency.ts': 'export const value: number = 1;'
        }
    }
});

const rule: Rule.RuleModule = {
    meta: {
        type: 'problem',
        schema: [],
        fixable: 'code',
        messages: {
            abstractProperty: 'Abstract property.',
            assertion: 'Type assertion.',
            numeric: 'Imported number.',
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
                const native = services.esTreeNodeToTSNodeMap.get(node.expression);
                const mapped = native === undefined ? undefined : services.tsNodeToESTreeNodeMap.get(native);
                if (mapped?.type !== node.expression.type) {
                    context.report({ node, messageId: 'nodeMapping' });
                    return;
                }
                if (checker.typeToString(services.getTypeAtLocation(node.expression)) === 'Promise<number>') {
                    context.report({
                        node,
                        messageId: 'numeric',
                        fix(fixer) {
                            return fixer.replaceText(node, '"fixed";');
                        }
                    });
                }
            }
        };
    }
};

const ruleTests = defineRuleTests({
    name: 'managed TypeScript rule parser',
    rule,
    configs: {
        syntax: { languageOptions: { parser: syntaxParser } },
        typed: { languageOptions: { parser: typedParser } }
    },
    defaultConfigs: [ 'syntax' ],
    valid: [
        { filename: 'sample.tsx', code: 'export const view = <div>Hello</div>;' },
        { filename: 'sample.ts', code: 'class Entry implements API.Value { constructor(public value: number) {} }' },
        { configs: [ 'typed' ], filename: 'sample.ts', code: '"text";' },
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
            code: 'import { value } from "./dependency"; Promise.resolve(value);',
            errors: [ { messageId: 'numeric', column: 39 } ],
            output: 'import { value } from "./dependency"; "fixed";'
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
        scope.assert.equal(result.summary.passed, 8);
        scope.assert.equal(result.summary.failed, 0);

        const messages = verifyRuleSource(
            'const value: = 3;',
            [ { files: [ '**/*.ts' ], languageOptions: { parser: typedParser } } ],
            { filename: 'sample.ts' }
        );
        scope.assert.equal(messages.length, 1);
        scope.assert.equal(messages[0]?.fatal, true);
        scope.assert.equal(messages[0]?.message, 'Parsing error: Type expected.');
        scope.assert.equal(messages[0]?.column, 14);
        return scope.assert.collect();
    }
);
