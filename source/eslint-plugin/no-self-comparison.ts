import { AST_NODE_TYPES as NodeType, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import type { CompositeCheckBuilder } from '../assert/assertion-extension.ts';
import { resolveAssertionMethod } from './assertion-methods.ts';
import { bindingAnalysis } from './binding-analysis.ts';

type Call = Readonly<Tree.CallExpression>;

const equalityNames: readonly (keyof CompositeCheckBuilder)[] = [ 'equal', 'notEqual', 'deepEqual', 'notDeepEqual' ];
const equalityChecks: ReadonlySet<string> = new Set(equalityNames);

export const noSelfComparison: TSESLint.RuleModule<'selfComparison'> = {
    meta: {
        type: 'problem',
        schema: [],
        messages: {
            selfComparison: 'Both operands of {{check}} read the same value. Use an independent expected value.'
        }
    },
    create(context) {
        const calls: Call[] = [];
        return bindingAnalysis(context.sourceCode, function report(analysis) {
            const method = resolveAssertionMethod(context.sourceCode, analysis, calls);
            calls.filter(analysis.sameStableOperands).forEach(function reportCall(call) {
                const expected = call.arguments[1];
                const origin = analysis.originOf(call.callee);
                if (expected !== undefined && origin !== null) {
                    const check = method(origin);
                    if (check !== null && check.surface !== 'require' && equalityChecks.has(check.name)) {
                        context.report({ node: expected, messageId: 'selfComparison', data: { check: check.name } });
                    }
                }
            });
        }, {
            query: null,
            stableOperands: true,
            visit(node) {
                if (node.type === NodeType.CallExpression) {
                    calls.push(node);
                }
            }
        });
    }
};
