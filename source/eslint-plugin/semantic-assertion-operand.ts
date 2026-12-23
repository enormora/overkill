import { AST_NODE_TYPES as NodeType, ASTUtils, TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { match } from 'ts-pattern';
import { findConstantInitializer } from './source-constant.ts';

type SourceCode = Readonly<TSESLint.SourceCode>;
type Expression = Readonly<Tree.Expression>;

export function unwrapExpression(expression: Expression): Expression {
    return match(expression)
        .with(
            { type: NodeType.TSAsExpression },
            { type: NodeType.TSNonNullExpression },
            { type: NodeType.TSSatisfiesExpression },
            { type: NodeType.TSTypeAssertion },
            { type: NodeType.TSInstantiationExpression },
            function (wrapper) {
                return unwrapExpression(wrapper.expression);
            }
        )
        .otherwise(function () {
            return expression;
        });
}

export function readMemberName(member: Readonly<Tree.MemberExpression>): string | null {
    if (member.optional) {
        return null;
    }
    const { property } = member;
    if (!member.computed && property.type === NodeType.Identifier) {
        return property.name;
    }
    return property.type === NodeType.Literal && typeof property.value === 'string' ? property.value : null;
}

function readBinding(source: SourceCode, identifier: Readonly<Tree.Identifier>): TSESLint.Scope.Variable | null {
    return ASTUtils.findVariable(source.getScope(identifier), identifier);
}

function isRuntimeDefinition(definition: Readonly<TSESLint.Scope.Definition>): boolean {
    return definition.type === TSESLint.Scope.DefinitionType.Parameter ||
        definition.type === TSESLint.Scope.DefinitionType.CatchClause ||
        definition.type === TSESLint.Scope.DefinitionType.Variable && !definition.parent.declare;
}

export function hasRuntimeBinding(source: SourceCode, identifier: Readonly<Tree.Identifier>): boolean {
    const variable = readBinding(source, identifier);
    return variable?.defs.some(isRuntimeDefinition) === true;
}

export function isGlobalIdentifier(source: SourceCode, expression: Expression, name: string): boolean {
    const identifier = unwrapExpression(expression);
    if (identifier.type !== NodeType.Identifier || identifier.name !== name) {
        return false;
    }
    const variable = readBinding(source, identifier);
    return variable !== null && variable.defs.length === 0 && variable.references.every(function isRead(reference) {
        return !reference.isWrite();
    });
}

function isInvokedDirectly(node: Readonly<Tree.Node>): boolean {
    const { parent } = node;
    return (parent?.type === NodeType.CallExpression || parent?.type === NodeType.NewExpression) &&
        Object.is(parent.callee, node);
}

function readDirectMember(node: Readonly<Tree.Node>): Readonly<Tree.MemberExpression> | null {
    const { parent } = node;
    return parent?.type === NodeType.MemberExpression && Object.is(parent.object, node) ? parent : null;
}

function isDirectIntrinsicUse(reference: TSESLint.Scope.Reference): boolean {
    const { identifier } = reference;
    if (isInvokedDirectly(identifier)) {
        return true;
    }
    const member = readDirectMember(identifier);
    if (member === null) {
        return false;
    }
    const name = readMemberName(member);
    return name !== null && name !== 'prototype' && isInvokedDirectly(member);
}

function canReachIntrinsic(reference: TSESLint.Scope.Reference, name: string): boolean {
    const member = readDirectMember(reference.identifier);
    const property = member === null ? null : readMemberName(member);
    return property === null || property === name;
}

export function hasUnmodifiedIntrinsics(source: SourceCode, name: string): boolean {
    const globalScope = source.getScope(source.ast);
    const variable = ASTUtils.findVariable(globalScope, name);
    if (variable?.references.every(isDirectIntrinsicUse) === false) {
        return false;
    }

    return [ 'globalThis', 'global', 'self', 'window' ].every(function cannotReachIntrinsic(globalName) {
        const globalObject = ASTUtils.findVariable(globalScope, globalName);
        return globalObject?.references.every(function isUnrelated(reference) {
            return !canReachIntrinsic(reference, name);
        }) ?? true;
    });
}

export function isUndefinedValue(source: SourceCode, expression: Expression): boolean {
    const value = unwrapExpression(expression);
    if (value.type === NodeType.UnaryExpression) {
        return value.operator === 'void' && value.argument.type === NodeType.Literal;
    }
    return isGlobalIdentifier(source, value, 'undefined');
}

export function readLocalOperand(source: SourceCode, expression: Expression): Expression {
    let value = unwrapExpression(expression);
    while (value.type === NodeType.Identifier) {
        const variable = readBinding(source, value);
        const hasRuntimeInitializer = variable?.defs.length === 1 && variable.defs.every(isRuntimeDefinition);
        const initializer = hasRuntimeInitializer ? findConstantInitializer(variable, value) : null;
        if (initializer === null) {
            break;
        }
        value = unwrapExpression(initializer);
    }
    return value;
}

function isStringSyntax(value: Expression): boolean {
    return value.type === NodeType.TemplateLiteral ||
        value.type === NodeType.Literal && typeof value.value === 'string';
}

export function isStringOperand(source: SourceCode, expression: Expression): boolean {
    return isStringSyntax(readLocalOperand(source, expression));
}

export function isEffectFreeStringOperand(source: SourceCode, expression: Expression): boolean {
    const value = unwrapExpression(expression);
    if (value.type === NodeType.Identifier) {
        return isStringOperand(source, value);
    }
    return isStringSyntax(value) && (value.type !== NodeType.TemplateLiteral || value.expressions.length === 0);
}

export function hasOrdinaryLength(source: SourceCode, expression: Expression): boolean {
    const value = readLocalOperand(source, expression);
    return value.type === NodeType.ArrayExpression || isStringSyntax(value);
}

function readLiteralNumber(value: Expression): number | null {
    return value.type === NodeType.Literal && typeof value.value === 'number' ? value.value : null;
}

function readSignedLiteralNumber(value: Expression): number | null {
    if (value.type !== NodeType.UnaryExpression || value.operator !== '+' && value.operator !== '-') {
        return readLiteralNumber(value);
    }
    const magnitude = readLiteralNumber(unwrapExpression(value.argument));
    return magnitude === null || value.operator === '+' ? magnitude : -magnitude;
}

function hasFiniteBitwiseResult(value: Expression): boolean {
    if (value.type !== NodeType.BinaryExpression) {
        return false;
    }
    return value.operator === '>>>' ||
        value.operator === '|' && readLiteralNumber(unwrapExpression(value.right)) === 0;
}

export function isFiniteNumberOperand(source: SourceCode, expression: Expression): boolean {
    const value = readLocalOperand(source, expression);
    return Number.isFinite(readSignedLiteralNumber(value)) || hasFiniteBitwiseResult(value);
}

export function agreesWithObjectIs(source: SourceCode, expression: Expression): boolean {
    const value = readLocalOperand(source, expression);
    const number = readSignedLiteralNumber(value);
    if (number !== null) {
        return number !== 0 && !Number.isNaN(number);
    }
    return value.type === NodeType.Literal || isStringSyntax(value) ||
        isGlobalIdentifier(source, value, 'Infinity') || isUndefinedValue(source, value);
}
