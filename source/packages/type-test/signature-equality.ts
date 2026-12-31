import type { Signature, Symbol as CompilerSymbol, TypeParameter } from 'typescript-compiler/async';
import { all, established, type RelationEvidence } from './relation-evidence.ts';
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

async function binder(context: Comparison, actual: TypeParameter, expected: TypeParameter): Promise<RelationEvidence> {
    const leftConst = await constParameter(context, actual);
    const rightConst = await constParameter(context, expected);
    if (leftConst === null || rightConst === null) {
        return unsupported;
    }
    return await all([
        Promise.resolve(established(leftConst === rightConst)),
        compareOptionalTypes(context, await actual.getConstraint(), await expected.getConstraint()),
        compareOptionalTypes(context, await actual.getDefault(), await expected.getDefault())
    ]);
}

async function genericParameters(
    context: Comparison,
    actual: Signature,
    expected: Signature
): Promise<RelationEvidence> {
    const left = await actual.getTypeParameters();
    const right = await expected.getTypeParameters();
    return await all(left.map(async function (type, position) {
        const target = right[position];
        return target === undefined ? established(false) : await binder(context, type, target);
    }));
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
    const shape = await parameterShape(context, left);
    const targetShape = await parameterShape(context, right);
    if (shape === null || targetShape === null) {
        return unsupported;
    }
    return await all([
        Promise.resolve(established(shape === targetShape)),
        context.compare(
            context,
            await context.analysis.checker.getParameterType(actual, index),
            await context.analysis.checker.getParameterType(expected, index)
        )
    ]);
}

async function parameters(context: Comparison, actual: Signature, expected: Signature): Promise<RelationEvidence> {
    const left = await actual.getParameters();
    const right = await expected.getParameters();
    if (left.length !== right.length) {
        return established(false);
    }
    return await all(left.map(async function (_symbol, index) {
        return await parameter(context, actual, expected, index);
    }));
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
    return await all([
        Promise.resolve(established(left.kind === right.kind && left.parameterIndex === right.parameterIndex)),
        compareOptionalTypes(context, left.type, right.type)
    ]);
}

export async function compareSignatures(
    context: Comparison,
    actual: Signature,
    expected: Signature
): Promise<RelationEvidence> {
    const paired = binders(context, await actual.getTypeParameters(), await expected.getTypeParameters());
    if (paired === null) {
        return established(false);
    }
    return await all([
        genericParameters(paired, actual, expected),
        parameters(paired, actual, expected),
        thisParameter(paired, actual, expected),
        predicates(paired, actual, expected),
        context.compare(
            paired,
            await context.analysis.checker.getReturnTypeOfSignature(actual),
            await context.analysis.checker.getReturnTypeOfSignature(expected)
        )
    ]);
}
