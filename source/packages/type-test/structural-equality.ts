import type { Type, TypeParameter, Signature, Symbol as CompilerSymbol, IndexInfo } from 'typescript-compiler/async';

import { sameAliasArguments } from './alias-equality.ts';
import { resolveForwardingAlias } from './forwarding-alias.ts';
import { invalidOperand } from './operand-evidence.ts';
import { sameNominalMember, sameNominalSymbols } from './nominal-evidence.ts';
import { compareSignatures } from './signature-equality.ts';
import type { TypeAnalysis } from './source-analysis-port.ts';

import { all, established, matchingEvidence, unorderedEvidence, type RelationEvidence } from './relation-evidence.ts';
import { unsupported, type Comparison } from './type-comparison.ts';

const maximumComparisonDepth = 256;

type ComparisonResult = RelationEvidence | null;

type ComparisonRule = (
    context: Comparison,
    actual: Type,
    expected: Type
) => ComparisonResult | Promise<ComparisonResult>;

function hasCompilerFlag(value: number, flag: number): boolean {
    // eslint-disable-next-line no-bitwise -- Compiler APIs encode public type and symbol metadata as bit flags.
    return (value & flag) !== 0;
}

function structured(type: Type): boolean {
    return type.isObjectType() || type.isIntersectionType();
}

function opaque(type: Type): boolean {
    return type.isConditionalType() || type.isIndexedAccessType() || type.isIndexType() ||
        type.isTemplateLiteralType() || type.isStringMappingType();
}

async function symbolicMapped(type: Type): Promise<boolean> {
    if (!type.isMappedType()) {
        return false;
    }
    const properties = await type.getProperties();
    return properties.length === 0;
}

function binderIdentity(context: Comparison, actual: TypeParameter, expected: TypeParameter): RelationEvidence {
    const target = context.binders.get(actual.id);
    if (target !== undefined) {
        return established(target === expected.id);
    }
    return actual.id === expected.id ? established(true) : unsupported;
}

function intrinsic(_context: Comparison, actual: Type, expected: Type): RelationEvidence | null {
    if (!actual.isIntrinsicType() && !expected.isIntrinsicType()) {
        return null;
    }
    if (!actual.isIntrinsicType() || !expected.isIntrinsicType()) {
        return established(false);
    }
    return established(actual.intrinsicName === expected.intrinsicName);
}

function literal(_context: Comparison, actual: Type, expected: Type): RelationEvidence | null {
    if (!actual.isLiteralType() && !expected.isLiteralType()) {
        return null;
    }
    if (!actual.isLiteralType() || !expected.isLiteralType()) {
        return established(false);
    }
    return established(actual.flags === expected.flags && actual.value === expected.value);
}

function typeParameter(context: Comparison, actual: Type, expected: Type): RelationEvidence | null {
    if (!actual.isTypeParameter() && !expected.isTypeParameter()) {
        return null;
    }
    if (!actual.isTypeParameter() || !expected.isTypeParameter()) {
        return unsupported;
    }
    return binderIdentity(context, actual, expected);
}

async function uniqueSymbol(context: Comparison, actual: Type, expected: Type): Promise<RelationEvidence | null> {
    const flag = context.analysis.compiler.TypeFlags.UniqueESSymbol;
    if (!hasCompilerFlag(actual.flags, flag) && !hasCompilerFlag(expected.flags, flag)) {
        return null;
    }
    if (!hasCompilerFlag(actual.flags, flag) || !hasCompilerFlag(expected.flags, flag)) {
        return established(false);
    }
    return await sameNominalSymbols(actual, expected, unsupported);
}

function symbolic(_context: Comparison, actual: Type, expected: Type): RelationEvidence | null {
    return opaque(actual) || opaque(expected) ? unsupported : null;
}

async function enumLiteral(context: Comparison, actual: Type, expected: Type): Promise<RelationEvidence | null> {
    const flag = context.analysis.compiler.TypeFlags.EnumLiteral;
    if (!hasCompilerFlag(actual.flags, flag) && !hasCompilerFlag(expected.flags, flag)) {
        return null;
    }
    if (!hasCompilerFlag(actual.flags, flag) || !hasCompilerFlag(expected.flags, flag)) {
        return established(false);
    }
    return await sameNominalSymbols(actual, expected, unsupported);
}

function comparisonBoundary(context: Comparison, key: string): RelationEvidence | null {
    if (context.active.has(key)) {
        return established(true);
    }
    if (context.active.size >= maximumComparisonDepth) {
        return {
            kind: 'inconclusive',
            reason: 'Equality evidence exceeds the supported recursive expansion depth of 256.'
        };
    }
    return null;
}

async function member(
    context: Comparison,
    actual: CompilerSymbol,
    expected: CompilerSymbol
): Promise<RelationEvidence> {
    const { checker, compiler } = context.analysis;
    const optional = hasCompilerFlag(actual.flags, compiler.SymbolFlags.Optional);
    const expectedOptional = hasCompilerFlag(expected.flags, compiler.SymbolFlags.Optional);
    if (
        optional !== expectedOptional ||
        await checker.isReadonlySymbol(actual) !== await checker.isReadonlySymbol(expected)
    ) {
        return established(false);
    }
    if (context.binders.size > 0 && !await sameNominalMember(compiler, actual, expected)) {
        return established(false);
    }
    return await context.compare(
        context,
        await checker.getTypeOfSymbol(actual),
        await checker.getTypeOfSymbol(expected)
    );
}

async function members(context: Comparison, actual: Type, expected: Type): Promise<RelationEvidence> {
    const left = await actual.getProperties();
    const right = await expected.getProperties();
    if (left.length !== right.length) {
        return established(false);
    }
    return await all(left.map(async function (symbol) {
        const target = right.find(function named(entry) {
            return entry.escapedName === symbol.escapedName;
        });
        return target === undefined ? established(false) : await member(context, symbol, target);
    }));
}

async function indexSignature(context: Comparison, actual: IndexInfo, expected: IndexInfo): Promise<RelationEvidence> {
    if (actual.isReadonly !== expected.isReadonly) {
        return established(false);
    }
    return await all([
        context.compare(context, actual.keyType, expected.keyType),
        context.compare(context, actual.valueType, expected.valueType)
    ]);
}

async function indexes(context: Comparison, actual: Type, expected: Type): Promise<RelationEvidence> {
    const left = await actual.getIndexInfos();
    const right = await expected.getIndexInfos();
    if (left.length !== right.length) {
        return established(false);
    }
    const matrix = await Promise.all(left.map(async function actualIndex(info) {
        return await Promise.all(right.map(async function expectedIndex(target) {
            return await indexSignature(context, info, target);
        }));
    }));
    return matchingEvidence(matrix, unsupported);
}

async function orderedEvidence<Entry>(
    actual: readonly Entry[],
    expected: readonly Entry[],
    compareEntries: (actual: Entry, expected: Entry) => Promise<RelationEvidence>
): Promise<RelationEvidence> {
    if (actual.length !== expected.length) {
        return established(false);
    }
    return await all(actual.map(async function (value, index) {
        const target = expected[index];
        return target === undefined ? established(false) : await compareEntries(value, target);
    }));
}

async function substitution(context: Comparison, actual: Type, expected: Type): Promise<RelationEvidence | null> {
    if (!actual.isSubstitutionType() && !expected.isSubstitutionType()) {
        return null;
    }
    return actual.isSubstitutionType() && expected.isSubstitutionType()
        ? await all([
            context.compare(context, await actual.getBaseType(), await expected.getBaseType()),
            context.compare(context, await actual.getConstraint(), await expected.getConstraint())
        ])
        : established(false);
}

async function unions(context: Comparison, actual: Type, expected: Type): Promise<RelationEvidence | null> {
    if (!actual.isUnionType() && !expected.isUnionType()) {
        return null;
    }
    return actual.isUnionType() && expected.isUnionType()
        ? await unorderedEvidence(
            await actual.getTypes(),
            await expected.getTypes(),
            unsupported,
            async function compareMember(left, right) {
                return await context.compare(context, left, right);
            }
        )
        : established(false);
}

async function mutuallyAssignable(context: Comparison, actual: Type, expected: Type): Promise<boolean> {
    return await context.analysis.checker.isTypeAssignableTo(actual, expected) &&
        await context.analysis.checker.isTypeAssignableTo(expected, actual);
}

async function sameReferenceArguments(context: Comparison, actual: Type, expected: Type): Promise<boolean> {
    if (!actual.isTypeReference() || !expected.isTypeReference()) {
        return false;
    }
    const [ leftTarget, rightTarget ] = await Promise.all([ actual.getTarget(), expected.getTarget() ]);
    if (leftTarget.id !== rightTarget.id) {
        return false;
    }
    const { checker } = context.analysis;
    const [ left, right ] = await Promise.all([ checker.getTypeArguments(actual), checker.getTypeArguments(expected) ]);
    const argumentsEvidence = await orderedEvidence(left, right, async function compareArgument(value, target) {
        return await context.compare(context, value, target);
    });
    return argumentsEvidence.kind === 'established' && argumentsEvidence.holds;
}

async function objectStructure(context: Comparison, actual: Type, expected: Type): Promise<RelationEvidence> {
    async function compareSignature(left: Signature, right: Signature): Promise<RelationEvidence> {
        return await compareSignatures(context, left, right);
    }
    return await all([
        members(context, actual, expected),
        indexes(context, actual, expected),
        orderedEvidence(await actual.getCallSignatures(), await expected.getCallSignatures(), compareSignature),
        orderedEvidence(
            await actual.getConstructSignatures(),
            await expected.getConstructSignatures(),
            compareSignature
        )
    ]);
}

async function compareObjectAliases(context: Comparison, actual: Type, expected: Type): Promise<boolean> {
    async function compareArgument(left: Type, right: Type): Promise<RelationEvidence> {
        return await context.compare(context, left, right);
    }
    if (await sameAliasArguments(context.analysis, actual, expected, compareArgument)) {
        return true;
    }
    const [ left, right ] = await Promise.all([
        resolveForwardingAlias(context.analysis, actual),
        resolveForwardingAlias(context.analysis, expected)
    ]);
    if (left === actual && right === expected) {
        return false;
    }
    const argumentsOfAlias = [ ...await left.getAliasTypeArguments(), ...await right.getAliasTypeArguments() ];
    return await invalidOperand(context.analysis, argumentsOfAlias, 'standard') === null &&
        await sameAliasArguments(context.analysis, left, right, compareArgument);
}

async function compareUnboundObjects(context: Comparison, actual: Type, expected: Type): Promise<RelationEvidence> {
    if (!await mutuallyAssignable(context, actual, expected)) {
        return established(false);
    }
    return await compareObjectAliases(context, actual, expected)
        ? established(true)
        : await objectStructure(context, actual, expected);
}

async function structuredEvidence(context: Comparison, actual: Type, expected: Type): Promise<RelationEvidence> {
    if (await symbolicMapped(actual) || await symbolicMapped(expected)) {
        return unsupported;
    }
    if (context.binders.size === 0) {
        return await compareUnboundObjects(context, actual, expected);
    }
    return await sameReferenceArguments(context, actual, expected)
        ? established(true)
        : await objectStructure(context, actual, expected);
}

async function tuples(context: Comparison, actual: Type, expected: Type): Promise<RelationEvidence | null> {
    if (!actual.isTupleType() || !expected.isTupleType()) {
        return null;
    }
    const [ left, right ] = await Promise.all([ actual.getTarget(), expected.getTarget() ]);
    if (
        left.readonly !== right.readonly || left.elementFlags.length !== right.elementFlags.length ||
        left.elementFlags.some(function differentFlag(flag, index) {
            return flag !== right.elementFlags[index];
        })
    ) {
        return established(false);
    }
    const { checker } = context.analysis;
    const [ leftElements, rightElements ] = await Promise.all([
        checker.getTypeArguments(actual),
        checker.getTypeArguments(expected)
    ]);
    return await orderedEvidence(leftElements, rightElements, async function compareElement(element, target) {
        return await context.compare(context, element, target);
    });
}

async function structure(context: Comparison, actual: Type, expected: Type): Promise<RelationEvidence | null> {
    return structured(actual) && structured(expected) ? await structuredEvidence(context, actual, expected) : null;
}

function compilerIdentity(context: Comparison, actual: Type, expected: Type): ComparisonResult {
    return context.binders.size === 0 && actual.id === expected.id && !opaque(actual) ? established(true) : null;
}

const rules: readonly ComparisonRule[] = [
    substitution,
    typeParameter,
    compilerIdentity,
    symbolic,
    intrinsic,
    enumLiteral,
    literal,
    uniqueSymbol,
    unions,
    tuples,
    structure
];

async function compare(context: Comparison, actual: Type, expected: Type): Promise<RelationEvidence> {
    const key = JSON.stringify([ actual.id, expected.id, Array.from(context.binders) ]);
    const boundary = comparisonBoundary(context, key);
    if (boundary !== null) {
        return boundary;
    }
    const nested = { ...context, active: new Set([ ...context.active, key ]) };
    for (const rule of rules) {
        const result = await rule(nested, actual, expected);
        if (result !== null) {
            return result;
        }
    }
    return unsupported;
}

export async function compareEquality(
    analysis: TypeAnalysis,
    actual: Type,
    expected: Type
): Promise<RelationEvidence> {
    return await compare({ analysis, compare, binders: new Map(), active: new Set() }, actual, expected);
}
