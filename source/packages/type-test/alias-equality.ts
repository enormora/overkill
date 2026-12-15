import type { Type } from 'typescript-compiler/async';
import type { Node, TypeNode } from 'typescript-compiler/ast';
import { sourceDeclarations } from './source-analysis.ts';
import type { SourceSymbol, TypeAnalysis } from './source-analysis-port.ts';
import type { RelationEvidence } from './relation-evidence.ts';

type TypeIdentity = Readonly<Pick<Type, 'id'>>;
type AliasSymbol = Pick<SourceSymbol, 'declarations'> & TypeIdentity;
export type AliasOperand<Argument extends TypeIdentity> = {
    readonly getAliasSymbol: () => Promise<AliasSymbol | undefined>;
    readonly getAliasTypeArguments: () => Promise<readonly Argument[]>;
};
type AliasAnalysis = {
    readonly compiler: Pick<TypeAnalysis['compiler'], 'isIdentifier' | 'isTypeAliasDeclaration'>;
    readonly checker: { readonly getTypeFromTypeNode: (node: TypeNode) => Promise<TypeIdentity>; };
};

function namesParameter(analysis: AliasAnalysis, names: ReadonlySet<string>, node: Node): boolean {
    if (analysis.compiler.isIdentifier(node) && names.has(node.text)) {
        return true;
    }
    return node.forEachChild(function visit(child) {
        return namesParameter(analysis, names, child) || undefined;
    }) === true;
}

async function defaultArguments(
    analysis: AliasAnalysis,
    symbol: AliasSymbol,
    offset: number
): Promise<readonly (TypeNode | undefined)[]> {
    const declarations = await sourceDeclarations(symbol);
    const declaration = declarations.find(analysis.compiler.isTypeAliasDeclaration);
    const parameters = declaration?.typeParameters ?? [];
    const names = new Set(parameters.map(function parameterName(parameter) {
        return parameter.name.text;
    }));
    return parameters.slice(offset).map(function independentDefault(parameter) {
        const node = parameter.defaultType;
        return node === undefined || namesParameter(analysis, names, node) ? undefined : node;
    });
}

async function matchesDefault(
    analysis: AliasAnalysis,
    node: TypeNode | undefined,
    argument: TypeIdentity
): Promise<boolean> {
    if (node === undefined) {
        return false;
    }
    const type = await analysis.checker.getTypeFromTypeNode(node);
    return type.id === argument.id;
}

async function matchesDefaults(
    analysis: AliasAnalysis,
    symbol: AliasSymbol,
    length: number,
    longer: readonly TypeIdentity[]
): Promise<boolean> {
    if (length === longer.length) {
        return true;
    }
    const defaults = await defaultArguments(analysis, symbol, length);
    for (const [ index, argument ] of longer.slice(length).entries()) {
        const node = defaults[index];
        if (!await matchesDefault(analysis, node, argument)) {
            return false;
        }
    }
    return true;
}

async function equivalentArguments<Argument extends TypeIdentity>(
    actual: readonly Argument[],
    expected: readonly Argument[],
    compare: (actual: Argument, expected: Argument) => Promise<RelationEvidence>
): Promise<boolean> {
    for (const [ index, argument ] of actual.entries()) {
        const target = expected[index];
        if (target === undefined) {
            return false;
        }
        const evidence = await compare(argument, target);
        if (evidence.kind !== 'established' || !evidence.holds) {
            return false;
        }
    }
    return true;
}

export async function sameAliasArguments<Argument extends TypeIdentity>(
    analysis: AliasAnalysis,
    actual: AliasOperand<Argument>,
    expected: AliasOperand<Argument>,
    compare: (actual: Argument, expected: Argument) => Promise<RelationEvidence>
): Promise<boolean> {
    const [ left, right ] = await Promise.all([ actual.getAliasSymbol(), expected.getAliasSymbol() ]);
    if (left === undefined || left.id !== right?.id) {
        return false;
    }
    const actualArguments = await actual.getAliasTypeArguments();
    const expectedArguments = await expected.getAliasTypeArguments();
    const length = Math.min(actualArguments.length, expectedArguments.length);
    const longer = actualArguments.length > length ? actualArguments : expectedArguments;
    return await matchesDefaults(analysis, left, length, longer) &&
        await equivalentArguments(actualArguments.slice(0, length), expectedArguments, compare);
}
