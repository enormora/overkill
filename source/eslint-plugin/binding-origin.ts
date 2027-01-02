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

function samePath(left: readonly string[], right: readonly string[]): boolean {
    return left.length === right.length && left.every(function (key, index) {
        return key === right[index];
    });
}

function sameParameter(left: CallbackParameter, right: CallbackParameter): boolean {
    return left.owner === right.owner && left.index === right.index;
}

function sameRoot(left: BindingOrigin['root'], right: BindingOrigin['root']): boolean {
    if (left.kind === 'import') {
        return right.kind === 'import' && left.source === right.source;
    }
    if (left.kind === 'parameter') {
        return right.kind === 'parameter' && sameParameter(left, right);
    }
    return left.kind === right.kind && left.node === right.node;
}

export function sameOrigin(left: BindingOrigin, right: BindingOrigin): boolean {
    if (left === right) {
        return true;
    }
    return left.annotation === right.annotation && left.builderOnly === right.builderOnly &&
        left.preboundOperands === right.preboundOperands && samePath(left.path, right.path) &&
        sameRoot(left.root, right.root);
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
