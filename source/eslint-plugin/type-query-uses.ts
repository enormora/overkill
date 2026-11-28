import { AST_NODE_TYPES as NodeType, type TSESLint } from '@typescript-eslint/utils';

export const typeQueryUses: TSESLint.RuleModule<never> = {
    meta: {
        type: 'problem',
        schema: [],
        messages: {}
    },
    create(context) {
        return {
            TSTypeQuery(node) {
                let name = node.exprName;
                while (name.type === NodeType.TSQualifiedName) {
                    name = name.left;
                }
                if (name.type === NodeType.Identifier) {
                    context.sourceCode.markVariableAsUsed(name.name, name);
                }
            }
        };
    }
};
