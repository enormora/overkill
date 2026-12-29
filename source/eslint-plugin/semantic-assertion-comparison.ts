import { AST_NODE_TYPES as NodeType, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import type { CompositeCheckBuilder } from '../assert/assertion-extension.ts';
import type { AssertAssertionFacade } from '../test-backbone/assertion-facade.ts';
import {
    agreesWithObjectIs,
    hasOrdinaryLength,
    hasRuntimeBinding,
    hasUnmodifiedIntrinsics,
    isFiniteNumberOperand,
    isUndefinedValue,
    readMemberName,
    unwrapExpression
} from './semantic-assertion-operand.ts';

type SourceCode = Readonly<TSESLint.SourceCode>;
type Expression = Readonly<Tree.Expression>;
type Operator = Tree.BinaryExpression['operator'];
export type SemanticAssertionMethod = keyof AssertAssertionFacade & keyof CompositeCheckBuilder;
type ComparisonChecks = { readonly positive: SemanticAssertionMethod; readonly negative: SemanticAssertionMethod; };
type OperandPair = readonly [left: Expression, right: Expression];
type TypeofExpression = Readonly<Tree.UnaryExpression> & { readonly operator: 'typeof'; };

const numericChecks = new Map<Operator, ComparisonChecks>([
    [ '>', { positive: 'greaterThan', negative: 'lessThanOrEqual' } ],
    [ '>=', { positive: 'greaterThanOrEqual', negative: 'lessThan' } ],
    [ '<', { positive: 'lessThan', negative: 'greaterThanOrEqual' } ],
    [ '<=', { positive: 'lessThanOrEqual', negative: 'greaterThan' } ]
]);

const typeChecks = new Map<string, SemanticAssertionMethod>([
    [ 'boolean', 'boolean' ],
    [ 'function', 'function' ],
    [ 'string', 'string' ]
]);

function isTypeofExpression(value: Expression): value is TypeofExpression {
    return value.type === NodeType.UnaryExpression && value.operator === 'typeof';
}

function findCheckForType(expected: Expression): SemanticAssertionMethod | null {
    return expected.type === NodeType.Literal && typeof expected.value === 'string'
        ? typeChecks.get(expected.value) ?? null
        : null;
}

function findTypeCheck(source: SourceCode, actual: Expression, expected: Expression): SemanticAssertionMethod | null {
    if (!isTypeofExpression(actual)) {
        return null;
    }
    const value = unwrapExpression(actual.argument);
    return value.type !== NodeType.Identifier || hasRuntimeBinding(source, value) ? findCheckForType(expected) : null;
}

function readExpectedLength(value: Expression): number | null {
    if (value.type !== NodeType.Literal || typeof value.value !== 'number') {
        return null;
    }
    return Number.isSafeInteger(value.value) && value.value >= 0 ? value.value : null;
}

function canCompareLength(source: SourceCode, operand: Expression): boolean {
    return operand.type === NodeType.MemberExpression && readMemberName(operand) === 'length' &&
        hasOrdinaryLength(source, operand.object) && hasUnmodifiedIntrinsics(source, 'Array');
}

function findCollectionCheck(
    source: SourceCode,
    actual: Expression,
    expected: Expression,
    shouldEqual: boolean
): SemanticAssertionMethod | null {
    const length = readExpectedLength(expected);
    if (length === null || !canCompareLength(source, actual)) {
        return null;
    }
    if (length === 0) {
        return shouldEqual ? 'empty' : 'notEmpty';
    }
    return shouldEqual ? 'length' : null;
}

function findPresenceCheck(
    source: SourceCode,
    operand: Expression,
    shouldEqual: boolean
): SemanticAssertionMethod | null {
    if (operand.type === NodeType.Literal && operand.raw === 'null') {
        return shouldEqual ? 'null' : 'notNull';
    }
    return shouldEqual && isUndefinedValue(source, operand) ? 'undefined' : null;
}

function findSpecializedEquality(
    source: SourceCode,
    left: Expression,
    right: Expression,
    shouldEqual: boolean
): SemanticAssertionMethod | null {
    return findCollectionCheck(source, left, right, shouldEqual) ??
        findCollectionCheck(source, right, left, shouldEqual) ??
        findPresenceCheck(source, right, shouldEqual) ?? findPresenceCheck(source, left, shouldEqual);
}

function findScalarEquality(
    source: SourceCode,
    left: Expression,
    right: Expression,
    shouldEqual: boolean
): SemanticAssertionMethod | null {
    const agrees = agreesWithObjectIs(source, left) || agreesWithObjectIs(source, right);
    if (!agrees || !hasUnmodifiedIntrinsics(source, 'Object')) {
        return null;
    }
    return shouldEqual ? 'equal' : 'notEqual';
}

function findEqualityCheck(
    source: SourceCode,
    left: Expression,
    right: Expression,
    shouldEqual: boolean
): SemanticAssertionMethod | null {
    if (isTypeofExpression(left) || isTypeofExpression(right)) {
        return shouldEqual ? findTypeCheck(source, left, right) ?? findTypeCheck(source, right, left) : null;
    }
    return findSpecializedEquality(source, left, right, shouldEqual) ??
        findScalarEquality(source, left, right, shouldEqual);
}

function canCompareFiniteNumbers(source: SourceCode, left: Expression, right: Expression): boolean {
    return isFiniteNumberOperand(source, left) && isFiniteNumberOperand(source, right) &&
        hasUnmodifiedIntrinsics(source, 'Number');
}

function findNumericCheck(
    source: SourceCode,
    operands: OperandPair,
    operator: Operator,
    shouldPass: boolean
): SemanticAssertionMethod | null {
    const check = numericChecks.get(operator);
    if (check === undefined || !canCompareFiniteNumbers(source, ...operands)) {
        return null;
    }
    return shouldPass ? check.positive : check.negative;
}

export function findComparisonCheck(
    source: SourceCode,
    expression: Readonly<Tree.BinaryExpression>,
    shouldPass: boolean
): SemanticAssertionMethod | null {
    if (expression.left.type === NodeType.PrivateIdentifier) {
        return null;
    }
    const left = unwrapExpression(expression.left);
    const right = unwrapExpression(expression.right);
    const { operator } = expression;
    if (operator === '===' || operator === '!==') {
        return findEqualityCheck(source, left, right, operator === '===' ? shouldPass : !shouldPass);
    }
    return findNumericCheck(source, [ left, right ], operator, shouldPass);
}
