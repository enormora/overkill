import type { Signature, Type } from 'typescript-beta/async';
import { sourceDeclarations } from './source-analysis.ts';
import type { TypeAnalysis } from './source-analysis-port.ts';

const maximumOperandTypes = 2048;
const maximumIdenticalOperandTypes = 32_768;
const identicalOperandBatchSize = 64;
const observedChildren = new WeakMap<TypeAnalysis, Map<number, Promise<readonly Type[]>>>();
export const recoveryTypeReason = 'Recovery types cannot establish a type relation.';

async function signatureTypes(checker: TypeAnalysis['checker'], signature: Signature): Promise<readonly Type[]> {
    const [ parameters, bindings, receiver, returns, predicate ] = await Promise.all([
        signature.getParameters(),
        signature.getTypeParameters(),
        signature.getThisParameter(),
        checker.getReturnTypeOfSignature(signature),
        checker.getTypePredicateOfSignature(signature)
    ]);
    const types = await Promise.all(parameters.map(async function parameterType(_parameter, index) {
        return await checker.getParameterType(signature, index);
    }));
    return [
        ...types,
        ...bindings,
        ...receiver === undefined ? [] : [ await checker.getTypeOfSymbol(receiver) ],
        returns,
        ...predicate?.type === undefined ? [] : [ predicate.type ]
    ];
}

async function memberTypes(checker: TypeAnalysis['checker'], type: Type): Promise<readonly Type[]> {
    const [ properties, indexes, calls, constructors ] = await Promise.all([
        type.getProperties(),
        type.getIndexInfos(),
        type.getCallSignatures(),
        type.getConstructSignatures()
    ]);
    const propertyTypes = properties.length === 0 ? [] : await checker.getTypeOfSymbol(properties);
    const signatures = await Promise.all([ ...calls, ...constructors ].map(async function types(signature) {
        return await signatureTypes(checker, signature);
    }));
    return [
        ...propertyTypes,
        ...indexes.flatMap(function indexTypes(index) {
            return [ index.keyType, index.valueType ];
        }),
        ...signatures.flat()
    ];
}

async function defaultLibraryType(analysis: TypeAnalysis, type: Type): Promise<boolean> {
    const symbol = type.isClassOrInterface() ? await type.getSymbol() : undefined;
    if (symbol === undefined || symbol.declarations.length === 0) {
        return false;
    }
    const declarations = await sourceDeclarations(symbol);
    const defaultLibrary = await Promise.all(declarations.map(async function library(declaration) {
        return await analysis.program.isSourceFileDefaultLibrary(declaration.getSourceFile());
    }));
    return declarations.length === symbol.declarations.length && defaultLibrary.every(Boolean);
}

async function declaredMemberTypes(analysis: TypeAnalysis, type: Type): Promise<readonly Type[]> {
    return await defaultLibraryType(analysis, type) ? [] : await memberTypes(analysis.checker, type);
}

async function objectTypes(analysis: TypeAnalysis, type: Type): Promise<readonly Type[]> {
    const aliases = await type.getAliasTypeArguments();
    if (!type.isTypeReference()) {
        return [ ...aliases, ...await declaredMemberTypes(analysis, type) ];
    }
    const argumentsOfType = await analysis.checker.getTypeArguments(type);
    const argumentsAndAliases = [ ...aliases, ...argumentsOfType ];
    if (type.isTupleType()) {
        return argumentsAndAliases;
    }
    const target = await type.getTarget();
    return target.id === type.id
        ? [ ...argumentsAndAliases, ...await declaredMemberTypes(analysis, type) ]
        : [ ...argumentsAndAliases, target ];
}

async function indexedTypes(type: Type): Promise<readonly Type[]> {
    if (type.isIndexType() || type.isStringMappingType()) {
        return [ await type.getTarget() ];
    }
    if (type.isIndexedAccessType()) {
        return await Promise.all([ type.getObjectType(), type.getIndexType() ]);
    }
    if (type.isSubstitutionType()) {
        return await Promise.all([ type.getBaseType(), type.getConstraint() ]);
    }
    return [];
}

async function relatedTypes(analysis: TypeAnalysis, type: Type): Promise<readonly (Type | undefined)[]> {
    if (type.isObjectType()) {
        return await objectTypes(analysis, type);
    }
    if (type.isTypeParameter()) {
        return await Promise.all([ type.getConstraint(), type.getDefault() ]);
    }
    if (type.isConditionalType()) {
        return await Promise.all([
            type.getCheckType(),
            type.getExtendsType(),
            type.getTrueType(),
            type.getFalseType()
        ]);
    }
    return await indexedTypes(type);
}

async function nestedTypes(analysis: TypeAnalysis, type: Type): Promise<readonly Type[]> {
    if (type.isUnionType() || type.isIntersectionType() || type.isTemplateLiteralType()) {
        return await type.getTypes();
    }
    const types = await relatedTypes(analysis, type);
    return types.filter(function available(child) {
        return child !== undefined;
    });
}

function childObservations(analysis: TypeAnalysis): Map<number, Promise<readonly Type[]>> {
    const existing = observedChildren.get(analysis);
    if (existing !== undefined) {
        return existing;
    }
    const children = new Map<number, Promise<readonly Type[]>>();
    observedChildren.set(analysis, children);
    return children;
}

async function inspectChildren(analysis: TypeAnalysis, type: Type): Promise<readonly Type[]> {
    const children = childObservations(analysis);
    const known = children.get(type.id);
    if (known !== undefined) {
        return await known;
    }
    const inspected = nestedTypes(analysis, type);
    if (children.size < maximumOperandTypes) {
        children.set(type.id, inspected);
    }
    return await inspected;
}

function operandProblem(type: Type, inspected: number, limit: number): string | null {
    if (type.isErrorType()) {
        return recoveryTypeReason;
    }
    return inspected >= limit
        ? `Type relation operands exceed the supported inspection limit of ${limit} types.`
        : null;
}

const inspectionPolicies = {
    identity: { limit: maximumIdenticalOperandTypes, batchSize: identicalOperandBatchSize },
    standard: { limit: maximumOperandTypes, batchSize: 1 }
} as const;
type OperandInspection = keyof typeof inspectionPolicies;
type InspectionPolicy = typeof inspectionPolicies[OperandInspection];
type PendingOperands = {
    readonly hasPending: () => boolean;
    readonly takeUnseen: () => Type | undefined;
    readonly inspectedCount: () => number;
    readonly add: (children: readonly Type[]) => void;
};
type OperandBatch =
    { readonly kind: 'batch'; readonly types: readonly Type[]; } |
    { readonly kind: 'problem'; readonly problem: string; };

function createPendingOperands(operands: readonly Type[]): PendingOperands {
    const pending = Array.from(operands);
    const seen = new Set<number>();
    return {
        hasPending() {
            return pending.length > 0;
        },
        takeUnseen() {
            for (let type = pending.pop(); type !== undefined; type = pending.pop()) {
                if (!seen.has(type.id)) {
                    seen.add(type.id);
                    return type;
                }
            }
            return undefined;
        },
        inspectedCount() {
            return seen.size;
        },
        add(children) {
            for (const child of children) {
                pending.push(child);
            }
        }
    };
}

function readOperandBatch(operands: PendingOperands, policy: InspectionPolicy): OperandBatch {
    const types: Type[] = [];
    for (let type = operands.takeUnseen(); type !== undefined; type = operands.takeUnseen()) {
        const problem = operandProblem(type, operands.inspectedCount() - 1, policy.limit);
        if (problem !== null) {
            return { kind: 'problem', problem };
        }
        types.push(type);
        if (types.length === policy.batchSize) {
            break;
        }
    }
    return { kind: 'batch', types };
}

export async function invalidOperand(
    analysis: TypeAnalysis,
    operands: readonly Type[],
    inspection: OperandInspection
): Promise<string | null> {
    const queue = createPendingOperands(operands);
    while (queue.hasPending()) {
        analysis.signal.throwIfAborted();
        const batch = readOperandBatch(queue, inspectionPolicies[inspection]);
        if (batch.kind === 'problem') {
            return batch.problem;
        }
        const inspected = await Promise.all(batch.types.map(async function childrenOf(type) {
            return await inspectChildren(analysis, type);
        }));
        queue.add(inspected.flat());
    }
    return null;
}
