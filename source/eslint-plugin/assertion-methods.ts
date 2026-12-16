import { AST_NODE_TYPES as NodeType, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { compositeAssertionFactories, scopeParameters } from './authoring-contracts.ts';
import type { BindingAnalysis } from './binding-analysis.ts';
import type { BindingOrigin, FunctionNode } from './binding-origin.ts';

type Call = Readonly<Tree.CallExpression>;
type SourceCode = Readonly<TSESLint.SourceCode>;
export type AssertionMethod = { readonly surface: 'assert' | 'builder' | 'require'; readonly name: string; };

function readPropertyName(property: Readonly<Tree.Property>): string | null {
    const { key } = property;
    if (key.type === NodeType.Identifier && !property.computed) {
        return key.name;
    }
    return key.type === NodeType.Literal && typeof key.value === 'string' ? key.value : null;
}

function isBuilderField(
    field: Readonly<Tree.Property | Tree.SpreadElement> | undefined
): field is Readonly<Tree.Property> {
    return field?.type === NodeType.Property && field.kind === 'init' && readPropertyName(field) === 'assert';
}

function resolveLocalFunction(origin: BindingOrigin | null): FunctionNode | null {
    return origin?.root.kind === 'function' && origin.path.length === 0 ? origin.root.node : null;
}

function resolveBuilderBody(call: Call, analysis: BindingAnalysis): FunctionNode | null {
    const [ definition ] = call.arguments;
    if (definition?.type !== NodeType.ObjectExpression) {
        return null;
    }
    const field = definition.properties.findLast(function (property) {
        return property.type === NodeType.SpreadElement || [ null, 'assert' ].includes(readPropertyName(property));
    });
    return isBuilderField(field) ? resolveLocalFunction(analysis.originOf(field.value)) : null;
}

const scopeMethodPathLength = 2;

function resolveScopeSurface(origin: BindingOrigin, owned: boolean): 'assert' | 'require' | null {
    const [ surface ] = origin.path;
    if (!owned || origin.builderOnly || origin.path.length !== scopeMethodPathLength) {
        return null;
    }
    return surface === 'assert' || surface === 'require' ? surface : null;
}

function isBuilderMethod(origin: BindingOrigin, builders: ReadonlySet<FunctionNode | null>): boolean {
    const { root, path } = origin;
    return root.kind === 'parameter' && root.index === 0 && path.length === 1 && builders.has(root.owner);
}

export function resolveAssertionMethod(
    source: SourceCode,
    analysis: BindingAnalysis,
    calls: readonly Call[]
): (origin: BindingOrigin) => AssertionMethod | null {
    const scopes = scopeParameters(source, analysis, calls);
    const builders = new Set(
        compositeAssertionFactories(source, analysis, calls).map(function (call) {
            return resolveBuilderBody(call, analysis);
        })
    );

    return function resolveMethod(origin) {
        const { root } = origin;
        const name = origin.path.at(-1);
        const isNotParameterRootKindOrHasPreboundOperands = root.kind !== 'parameter' || origin.preboundOperands;
        if (isNotParameterRootKindOrHasPreboundOperands || name === undefined) {
            return null;
        }
        if (isBuilderMethod(origin, builders)) {
            return { surface: 'builder', name };
        }
        const owned = scopes.some(function (scope) {
            return scope.body === root.owner && scope.index === root.index;
        });
        const surface = resolveScopeSurface(origin, owned);
        return surface === null ? null : { surface, name };
    };
}
