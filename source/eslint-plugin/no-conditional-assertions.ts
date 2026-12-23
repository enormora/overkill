import { AST_NODE_TYPES as NodeType, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { bindingAnalysis } from './binding-analysis.ts';
import { findSkippableChecks } from './skippable-checks.ts';

export const noConditionalAssertions: TSESLint.RuleModule<'conditionalAssertion'> = {
    meta: {
        type: 'problem',
        schema: [],
        messages: {
            conditionalAssertion: 'This check can be skipped. Run it on every path, or stop early with `require`.'
        }
    },
    create(context) {
        const calls: Readonly<Tree.CallExpression>[] = [];
        return bindingAnalysis(context.sourceCode, function report(analysis, root) {
            for (const node of findSkippableChecks(context.sourceCode, analysis, root, calls)) {
                context.report({ node, messageId: 'conditionalAssertion' });
            }
        }, {
            query: null,
            stableOperands: false,
            visit(node) {
                if (node.type === NodeType.CallExpression) {
                    calls.push(node);
                }
            }
        });
    }
};
