import { AST_NODE_TYPES as NodeType, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import type ts from 'typescript';
import { isPatternOperand } from './pattern-operand.ts';
import { isStringOperand, unwrapExpression } from './semantic-assertion-operand.ts';

type SourceCode = Readonly<TSESLint.SourceCode>;
type Expression = Readonly<Tree.Expression>;
type ReceiverType = 'other' | 'string' | 'unknown';
type MethodCall = { readonly name: string; readonly receiver: Expression; };

const stringOnlyMethods: ReadonlySet<string> = new Set([ 'startsWith', 'endsWith' ]);

function unwrapPredicate(predicate: Expression): Expression {
    const value = unwrapExpression(predicate);
    if (value.type === NodeType.ChainExpression) {
        return unwrapPredicate(value.expression);
    }
    return value.type === NodeType.UnaryExpression && value.operator === '!' ? unwrapPredicate(value.argument) : value;
}

function readMethodCall(predicate: Expression): MethodCall | null {
    const value = unwrapPredicate(predicate);
    if (value.type !== NodeType.CallExpression || value.callee.type !== NodeType.MemberExpression) {
        return null;
    }
    const { object, property, computed } = value.callee;
    return !computed && property.type === NodeType.Identifier ? { name: property.name, receiver: object } : null;
}

function classifyType(checker: ts.TypeChecker, type: Readonly<ts.Type>): ReceiverType {
    if (checker.typeToString(type) === 'any') {
        return 'unknown';
    }
    return checker.isTypeAssignableTo(checker.getNonNullableType(type), checker.getStringType()) ? 'string' : 'other';
}

function readReceiverType(source: SourceCode, receiver: Expression): ReceiverType {
    const { program, esTreeNodeToTSNodeMap } = source.parserServices ?? {};
    if (program === null || program === undefined || esTreeNodeToTSNodeMap === undefined) {
        return 'unknown';
    }
    const checker = program.getTypeChecker();
    return classifyType(checker, checker.getTypeAtLocation(esTreeNodeToTSNodeMap.get(receiver)));
}

function readsPartOfString(source: SourceCode, call: MethodCall): boolean {
    const { name, receiver } = call;
    if (name !== 'includes' && !stringOnlyMethods.has(name)) {
        return false;
    }
    if (isStringOperand(source, receiver)) {
        return true;
    }
    const type = readReceiverType(source, receiver);
    return type === 'string' || type === 'unknown' && stringOnlyMethods.has(name);
}

export function isLooseStringPredicate(source: SourceCode, predicate: Expression): boolean {
    const call = readMethodCall(predicate);
    if (call === null) {
        return false;
    }
    return call.name === 'test' ? isPatternOperand(source, call.receiver) : readsPartOfString(source, call);
}
