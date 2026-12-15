import type { Symbol as CompilerSymbol, Type } from 'typescript-compiler/async';
import type { EntityName, TypeAliasDeclaration, TypeNode, TypeReferenceNode } from 'typescript-compiler/ast';

import type { AliasOperand } from './alias-equality.ts';
import { sourceDeclarations } from './source-analysis.ts';
import type { TypeAnalysis } from './source-analysis-port.ts';

async function aliasDeclaration(
    analysis: TypeAnalysis,
    symbol: CompilerSymbol
): Promise<TypeAliasDeclaration | undefined> {
    const declarations = await sourceDeclarations(symbol);
    const [ declaration ] = declarations;
    if (declaration === undefined || symbol.declarations.length !== 1) {
        return undefined;
    }
    return analysis.compiler.isTypeAliasDeclaration(declaration) ? declaration : undefined;
}

function unwrapParentheses(analysis: TypeAnalysis, node: TypeNode): TypeNode {
    return analysis.compiler.isParenthesizedTypeNode(node) ? unwrapParentheses(analysis, node.type) : node;
}

async function forwardingReference(
    analysis: TypeAnalysis,
    symbol: CompilerSymbol
): Promise<TypeReferenceNode | undefined> {
    const declaration = await aliasDeclaration(analysis, symbol);
    if (declaration === undefined || (declaration.typeParameters?.length ?? 0) > 0) {
        return undefined;
    }
    const reference = unwrapParentheses(analysis, declaration.type);
    return analysis.compiler.isTypeReferenceNode(reference) ? reference : undefined;
}

async function referencedAlias(analysis: TypeAnalysis, name: EntityName): Promise<CompilerSymbol | undefined> {
    const { checker } = analysis;
    const symbol = await checker.getSymbolAtLocation(name);
    if (symbol === undefined) {
        return undefined;
    }
    return symbol.flags === analysis.compiler.SymbolFlags.Alias
        ? await checker.getAliasedSymbol(symbol)
        : symbol;
}

type ForwardingAlias = { readonly symbol: CompilerSymbol; readonly operand: AliasOperand<Type>; };

async function readForwardingAlias(analysis: TypeAnalysis, symbol: CompilerSymbol): Promise<ForwardingAlias | null> {
    const reference = await forwardingReference(analysis, symbol);
    if (reference === undefined) {
        return null;
    }
    const target = await referencedAlias(analysis, reference.typeName);
    if (target === undefined || await aliasDeclaration(analysis, target) === undefined) {
        return null;
    }
    const argumentsOfAlias = await Promise.all(
        (reference.typeArguments ?? []).map(async function resolveArgument(argument) {
            return await analysis.checker.getTypeFromTypeNode(argument);
        })
    );
    return {
        symbol: target,
        operand: {
            async getAliasSymbol() {
                return target;
            },
            async getAliasTypeArguments() {
                return argumentsOfAlias;
            }
        }
    };
}

export async function resolveForwardingAlias(analysis: TypeAnalysis, type: Type): Promise<AliasOperand<Type>> {
    const symbol = await type.getAliasSymbol();
    if (symbol === undefined) {
        return type;
    }
    const visited = new Set<number>();
    async function followAlias(current: ForwardingAlias): Promise<AliasOperand<Type> | null> {
        analysis.signal.throwIfAborted();
        if (visited.has(current.symbol.id)) {
            return null;
        }
        visited.add(current.symbol.id);
        const forwarded = await readForwardingAlias(analysis, current.symbol);
        return forwarded === null ? current.operand : await followAlias(forwarded);
    }
    return await followAlias({ symbol, operand: type }) ?? type;
}
