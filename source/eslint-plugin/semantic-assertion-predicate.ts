import { AST_NODE_TYPES as NodeType, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { findComparisonCheck, type SemanticAssertionMethod } from './semantic-assertion-comparison.ts';
import {
    hasUnmodifiedIntrinsics,
    isEffectFreeStringOperand,
    isGlobalIdentifier,
    isStringOperand,
    readMemberName,
    unwrapExpression
} from './semantic-assertion-operand.ts';

type SourceCode = Readonly<TSESLint.SourceCode>;
type Expression = Readonly<Tree.Expression>;
type Argument = Readonly<Tree.CallExpressionArgument>;
type MemberCall = { readonly name: string; readonly receiver: Expression; readonly arguments: readonly Argument[]; };
type UnaryMemberCall = { readonly name: string; readonly receiver: Expression; readonly argument: Expression; };

export type BooleanAssertion = {
    readonly predicate: Expression;
    readonly shouldPass: boolean;
};

const stringChecks: readonly SemanticAssertionMethod[] = [ 'includes', 'startsWith', 'endsWith' ];
const sameValueOperandCount = 2;

function readMemberCall(expression: Readonly<Tree.CallExpression>): MemberCall | null {
    const { callee } = expression;
    if (expression.optional || callee.type !== NodeType.MemberExpression) {
        return null;
    }
    const name = readMemberName(callee);
    return name === null ? null : { name, receiver: callee.object, arguments: expression.arguments };
}

function callsNativeMethod(source: SourceCode, receiver: Expression, intrinsic: string): boolean {
    return isGlobalIdentifier(source, receiver, intrinsic) && hasUnmodifiedIntrinsics(source, intrinsic);
}

function findStringCheck(source: SourceCode, call: UnaryMemberCall): SemanticAssertionMethod | null {
    const name = stringChecks.find(function matchesMethod(check) {
        return check === call.name;
    });
    const { receiver, argument } = call;
    const hasStringOperands = isStringOperand(source, receiver) && isEffectFreeStringOperand(source, argument);
    return hasStringOperands && hasUnmodifiedIntrinsics(source, 'String') ? name ?? null : null;
}

function findRegexCheck(
    source: SourceCode,
    call: UnaryMemberCall,
    shouldPass: boolean
): SemanticAssertionMethod | null {
    const pattern = unwrapExpression(call.receiver);
    if (
        pattern.type !== NodeType.Literal || !Object.hasOwn(pattern, 'regex') ||
        !isEffectFreeStringOperand(source, call.argument) || !hasUnmodifiedIntrinsics(source, 'RegExp')
    ) {
        return null;
    }
    return shouldPass ? 'match' : 'notMatch';
}

function findSameValueCheck(source: SourceCode, call: MemberCall, shouldPass: boolean): SemanticAssertionMethod | null {
    const { arguments: args } = call;
    const hasSpread = args.some(function isSpreadOperand(argument) {
        return argument.type === NodeType.SpreadElement;
    });
    if (
        hasSpread || args.length !== sameValueOperandCount || !callsNativeMethod(source, call.receiver, 'Object')
    ) {
        return null;
    }
    return shouldPass ? 'equal' : 'notEqual';
}

function findUnaryCallCheck(
    source: SourceCode,
    call: UnaryMemberCall,
    shouldPass: boolean
): SemanticAssertionMethod | null {
    if (call.name === 'test') {
        return findRegexCheck(source, call, shouldPass);
    }
    if (shouldPass && call.name === 'isFinite' && callsNativeMethod(source, call.receiver, 'Number')) {
        return 'number';
    }
    return shouldPass ? findStringCheck(source, call) : null;
}

function findCallCheck(
    source: SourceCode,
    expression: Readonly<Tree.CallExpression>,
    shouldPass: boolean
): SemanticAssertionMethod | null {
    const call = readMemberCall(expression);
    if (call === null) {
        return null;
    }
    if (call.name === 'is') {
        return findSameValueCheck(source, call, shouldPass);
    }
    const [ argument, extra ] = call.arguments;
    if (argument === undefined || extra !== undefined || argument.type === NodeType.SpreadElement) {
        return null;
    }
    return findUnaryCallCheck(source, { name: call.name, receiver: call.receiver, argument }, shouldPass);
}

export function findSemanticAssertion(
    assertion: BooleanAssertion,
    source: SourceCode
): SemanticAssertionMethod | null {
    let predicate = unwrapExpression(assertion.predicate);
    let { shouldPass } = assertion;
    while (predicate.type === NodeType.UnaryExpression && predicate.operator === '!') {
        predicate = unwrapExpression(predicate.argument);
        shouldPass = !shouldPass;
    }

    if (predicate.type === NodeType.BinaryExpression) {
        return findComparisonCheck(source, predicate, shouldPass);
    }
    return predicate.type === NodeType.CallExpression ? findCallCheck(source, predicate, shouldPass) : null;
}
