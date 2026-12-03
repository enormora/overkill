import type { Rule } from 'eslint';
import { test } from '@overkill-dev/test';

import { createRoot, createTestPlan, execute } from '../packages/engine/engine.entry-point.ts';
import { defineRuleTests } from '../packages/eslint-test/eslint-test.entry-point.ts';
import { createTypeScriptRuleParser } from '../packages/eslint-test/typescript.entry-point.ts';

type TypeChecker = {
    readonly getTypeAtLocation: (node: unknown) => unknown;
    readonly typeToString: (type: unknown) => string;
};
type TypeInformation = {
    readonly program: { readonly getTypeChecker: () => TypeChecker; } | null;
    readonly esTreeNodeToTSNodeMap: { readonly get: (node: unknown) => unknown; };
};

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
            assertion: 'Type assertion.',
            numeric: 'Imported number.',
            typeOperator: 'Keyof.',
            update: 'Increment.'
        }
    },
    create(context) {
        const services = context.sourceCode.parserServices as TypeInformation;
        return {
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
                if (checker.typeToString(checker.getTypeAtLocation(native)) === 'Promise<number>') {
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
        { configs: [ 'typed' ], filename: 'sample.ts', code: '"text";' }
    ],
    invalid: [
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
        scope.assert.equal(result.summary.passed, 6);
        scope.assert.equal(result.summary.failed, 0);
        return scope.assert.collect();
    }
);
