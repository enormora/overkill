import type { Signature, Symbol as CompilerSymbol, TypeParameter } from 'typescript-compiler/async';
import { combinedEvidence, established, type RelationEvidence } from './relation-evidence.ts';
import { sourceDeclarations } from './source-analysis.ts';
import { compareOptionalTypes, unsupported, type Comparison } from './type-comparison.ts';

function binders(
    context: Comparison,
    actual: readonly TypeParameter[],
    expected: readonly TypeParameter[]
): Comparison | null {
    if (actual.length !== expected.length) {
        return null;
    }
    const correspondence = new Map(context.binders);
    for (const [ index, binding ] of actual.entries()) {
        const target = expected[index];
        if (target === undefined) {
            return null;
        }
        correspondence.set(binding.id, target.id);
    }
    return { ...context, binders: correspondence };
}

async function signatureParameter(callSignature: Signature, index: number): Promise<CompilerSymbol | undefined> {
    const declaredParameters = await callSignature.getParameters();
    return declaredParameters[index];
}

async function constParameter(context: Comparison, binding: TypeParameter): Promise<boolean | null> {
    const symbol = await binding.getSymbol();
    if (symbol === undefined) {
        return null;
    }
    const declarations = await sourceDeclarations(symbol);
    const declaration = declarations.find(context.analysis.compiler.isTypeParameterDeclaration);
    if (declaration === undefined) {
        return null;
    }
    return declaration.modifiers?.some(function constModifier(modifier) {
        return modifier.kind === context.analysis.compiler.SyntaxKind.ConstKeyword;
    }) ?? false;
}

async function parameterShape(context: Comparison, symbol: CompilerSymbol): Promise<string | null> {
    const declarations = await sourceDeclarations(symbol);
    const declaration = declarations.find(context.analysis.compiler.isParameterDeclaration);
    return declaration === undefined ? null : JSON.stringify([
        declaration.questionToken !== undefined || declaration.initializer !== undefined,
        declaration.dotDotDotToken !== undefined
    ]);
}

async function compareParameterShapes(
    context: Comparison,
    actual: CompilerSymbol,
    expected: CompilerSymbol
): Promise<RelationEvidence> {
    const shape = await parameterShape(context, actual);
    const targetShape = await parameterShape(context, expected);
    return shape === null || targetShape === null ? unsupported : established(shape === targetShape);
}

async function compareParameterTypes(
    context: Comparison,
    actual: Signature,
    expected: Signature,
    index: number
): Promise<RelationEvidence> {
    return await context.compare(
        context,
        await context.analysis.checker.getParameterType(actual, index),
        await context.analysis.checker.getParameterType(expected, index)
    );
}

async function binder(context: Comparison, actual: TypeParameter, expected: TypeParameter): Promise<RelationEvidence> {
    const leftConst = await constParameter(context, actual);
    const rightConst = await constParameter(context, expected);
    if (leftConst === null || rightConst === null) {
        return unsupported;
    }
    if (leftConst !== rightConst) {
        return established(false);
    }
    const bounds = [
        { left: await actual.getConstraint(), right: await expected.getConstraint() },
        { left: await actual.getDefault(), right: await expected.getDefault() }
    ];
    return await combinedEvidence(bounds, async function compareBound({ left, right }) {
        return await compareOptionalTypes(context, left, right);
    });
}

async function genericParameters(
    context: Comparison,
    actual: Signature,
    expected: Signature
): Promise<RelationEvidence> {
    const left = await actual.getTypeParameters();
    const right = await expected.getTypeParameters();
    return await combinedEvidence(left, async function compareBinder(type, position) {
        const target = right[position];
        return target === undefined ? established(false) : await binder(context, type, target);
    });
}

async function parameter(
    context: Comparison,
    actual: Signature,
    expected: Signature,
    index: number
): Promise<RelationEvidence> {
    const left = await signatureParameter(actual, index);
    const right = await signatureParameter(expected, index);
    if (left === undefined || right === undefined) {
        return established(false);
    }
    const shapes = await compareParameterShapes(context, left, right);
    return shapes.kind === 'established' && shapes.holds
        ? await compareParameterTypes(context, actual, expected, index)
        : shapes;
}

async function parameters(context: Comparison, actual: Signature, expected: Signature): Promise<RelationEvidence> {
    const left = await actual.getParameters();
    const right = await expected.getParameters();
    if (left.length !== right.length) {
        return established(false);
    }
    return await combinedEvidence(left, async function compareParameter(_symbol, index) {
        return await parameter(context, actual, expected, index);
    });
}

async function thisParameter(context: Comparison, actual: Signature, expected: Signature): Promise<RelationEvidence> {
    const left = await actual.getThisParameter();
    const right = await expected.getThisParameter();
    return await compareOptionalTypes(
        context,
        left === undefined ? undefined : await context.analysis.checker.getTypeOfSymbol(left),
        right === undefined ? undefined : await context.analysis.checker.getTypeOfSymbol(right)
    );
}

async function predicates(context: Comparison, actual: Signature, expected: Signature): Promise<RelationEvidence> {
    const left = await context.analysis.checker.getTypePredicateOfSignature(actual);
    const right = await context.analysis.checker.getTypePredicateOfSignature(expected);
    if (left === undefined || right === undefined) {
        return established(left === right);
    }
    if (left.kind !== right.kind || left.parameterIndex !== right.parameterIndex) {
        return established(false);
    }
    return await compareOptionalTypes(context, left.type, right.type);
}

async function returnType(context: Comparison, actual: Signature, expected: Signature): Promise<RelationEvidence> {
    return await context.compare(
        context,
        await context.analysis.checker.getReturnTypeOfSignature(actual),
        await context.analysis.checker.getReturnTypeOfSignature(expected)
    );
}

type SignatureComparison = (context: Comparison, actual: Signature, expected: Signature) => Promise<RelationEvidence>;

const signatureComparisons: readonly SignatureComparison[] = [
    genericParameters,
    parameters,
    thisParameter,
    predicates,
    returnType
];

export async function compareSignatures(
    context: Comparison,
    actual: Signature,
    expected: Signature
): Promise<RelationEvidence> {
    const paired = binders(context, await actual.getTypeParameters(), await expected.getTypeParameters());
    if (paired === null) {
        return established(false);
    }
    return await combinedEvidence(signatureComparisons, async function compareSignaturePart(comparePart) {
        return await comparePart(paired, actual, expected);
    });
}
