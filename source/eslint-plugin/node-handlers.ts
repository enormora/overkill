import type { AST_NODE_TYPES as NodeType, TSESTree as Tree } from '@typescript-eslint/utils';

type NodeOf<Type extends NodeType> = {
    readonly [Key in Type]: Extract<Tree.Node, { readonly type: Key; }> & { readonly type: Key; };
}[Type];

export type WrapperExpression =
    Tree.ChainExpression |
    Tree.TSAsExpression |
    Tree.TSInstantiationExpression |
    Tree.TSNonNullExpression |
    Tree.TSSatisfiesExpression |
    Tree.TSTypeAssertion;

export type NodeHandlers<Input, Result> = {
    readonly [Type in NodeType]?: (node: NodeOf<Type>, input: Input) => Result;
};

export function handleNode<Type extends NodeType, Input, Result>(
    handlers: NodeHandlers<Input, Result>,
    node: NodeOf<Type>,
    input: Input
): Result | undefined {
    const handle: NodeHandlers<Input, Result>[Type] = handlers[node.type];
    return handle?.(node, input);
}
