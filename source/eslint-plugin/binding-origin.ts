import { match } from 'ts-pattern';
import { AST_NODE_TYPES as NodeType, type TSESTree as Tree } from '@typescript-eslint/utils';

type FunctionExpression = Readonly<Tree.ArrowFunctionExpression | Tree.FunctionExpression>;
export type FunctionNode = FunctionExpression | Readonly<Tree.FunctionDeclaration>;

type LocalFunction = { readonly kind: 'function'; readonly node: FunctionNode; };
type CallResult = { readonly kind: 'call'; readonly node: Readonly<Tree.CallExpression>; };
type Construction = { readonly kind: 'construction'; readonly node: Readonly<Tree.NewExpression>; };
type ModuleImport = { readonly kind: 'import'; readonly source: string; };
type CallbackParameter = { readonly kind: 'parameter'; readonly owner: FunctionNode; readonly index: number; };

export type BindingOrigin = {
    readonly root: CallbackParameter | CallResult | Construction | LocalFunction | ModuleImport;
    readonly path: readonly string[];
    readonly builderOnly: boolean;
    readonly preboundOperands: boolean;
    readonly annotation: Readonly<Tree.Expression> | 'unknown' | null;
};

export function sameOrigin(left: BindingOrigin, right: BindingOrigin): boolean {
    if (
        left.annotation !== right.annotation || left.builderOnly !== right.builderOnly ||
        left.preboundOperands !== right.preboundOperands ||
        left.path.length !== right.path.length || left.path.some(function (key, index) {
            return key !== right.path[index];
        })
    ) {
        return false;
    }
    return match(left.root)
        .with({ kind: 'import' }, function (matched) {
            return right.root.kind === 'import' && matched.source === right.root.source;
        })
        .with({ kind: 'parameter' }, function (matched) {
            return right.root.kind === 'parameter' && matched.owner === right.root.owner &&
                matched.index === right.root.index;
        })
        .with({ kind: 'call' }, function (matched) {
            return right.root.kind === 'call' && matched.node === right.root.node;
        })
        .with({ kind: 'construction' }, function (matched) {
            return right.root.kind === 'construction' && matched.node === right.root.node;
        })
        .with({ kind: 'function' }, function (matched) {
            return right.root.kind === 'function' && matched.node === right.root.node;
        })
        .exhaustive();
}

export function coversOrigin(prefix: BindingOrigin, origin: BindingOrigin): boolean {
    return sameOrigin(prefix, {
        ...origin,
        annotation: prefix.annotation,
        path: origin.path.slice(0, prefix.path.length),
        preboundOperands: prefix.preboundOperands
    });
}

const functionTypes: ReadonlySet<NodeType> = new Set([
    NodeType.ArrowFunctionExpression,
    NodeType.FunctionExpression,
    NodeType.FunctionDeclaration
]);

export function isFunction(node: Readonly<Tree.Node>): node is FunctionNode {
    return functionTypes.has(node.type);
}

export function enclosingFunction(node: Readonly<Tree.Node>): FunctionNode | null {
    for (let parent = node.parent ?? undefined; parent !== undefined; parent = parent.parent ?? undefined) {
        if (isFunction(parent)) {
            return parent;
        }
    }
    return null;
}
