import { isDeepStrictEqual } from 'node:util';
import { AST_NODE_TYPES as NodeType, ASTUtils, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import type { CompositeCheckBuilder } from '../assert/assertion-extension.ts';
import type { RequireAssertionFacade } from '../test-backbone/require-assertion-facade.ts';
import type { AssertionCall } from './assertion-pair-observations.ts';
import type { BindingAnalysis } from './binding-analysis.ts';
import type { BindingOrigin } from './binding-origin.ts';
import type { AssertionMethod } from './assertion-methods.ts';
import { readMemberName, unwrapExpression } from './semantic-assertion-operand.ts';
import { createConstantClassifier } from './source-constant.ts';

type Source = Readonly<TSESLint.SourceCode>;
type Expression = Readonly<Tree.Expression>;
type OperandKind = 'data' | 'regex' | 'scalar' | 'value';
type CheckWithoutComparableOperands =
    'annotated' |
    'compared' |
    'fromRejectable' |
    'fromThrowable' |
    'group' |
    'instanceOf' |
    'rejects' |
    'signal' |
    'throws';
type CheckName = Exclude<keyof CompositeCheckBuilder, CheckWithoutComparableOperands>;

const checkOperandsByName: Readonly<Record<CheckName, readonly OperandKind[]>> = {
    array: [ 'value' ],
    arrayContainsPartial: [ 'data', 'data' ],
    between: [ 'value', 'scalar', 'scalar' ],
    boolean: [ 'value' ],
    deepEqual: [ 'data', 'data' ],
    defined: [ 'value' ],
    empty: [ 'data' ],
    endsWith: [ 'value', 'value' ],
    equal: [ 'value', 'value' ],
    fail: [],
    false: [ 'value' ],
    function: [ 'value' ],
    greaterThan: [ 'value', 'value' ],
    greaterThanOrEqual: [ 'value', 'value' ],
    hasProperty: [ 'data', 'scalar' ],
    includes: [ 'value', 'value' ],
    length: [ 'data', 'scalar' ],
    lessThan: [ 'value', 'value' ],
    lessThanOrEqual: [ 'value', 'value' ],
    match: [ 'value', 'regex' ],
    membersPartialDeepEqual: [ 'data', 'data' ],
    notDeepEqual: [ 'data', 'data' ],
    notEmpty: [ 'data' ],
    notEqual: [ 'value', 'value' ],
    notMatch: [ 'value', 'regex' ],
    notNull: [ 'value' ],
    null: [ 'value' ],
    number: [ 'value' ],
    object: [ 'data' ],
    partialDeepEqual: [ 'data', 'data' ],
    startsWith: [ 'value', 'value' ],
    string: [ 'value' ],
    true: [ 'value' ],
    undefined: [ 'value' ]
};
const checks: ReadonlyMap<string, readonly OperandKind[]> = new Map(Object.entries(checkOperandsByName));

const requireChecks: ReadonlySet<string> = new Set<Exclude<keyof RequireAssertionFacade, 'annotated' | 'instanceOf'>>([
    'array',
    'boolean',
    'defined',
    'equal',
    'function',
    'hasProperty',
    'notNull',
    'null',
    'number',
    'object',
    'string'
]);

type StaticValue = { readonly value: unknown; };
type ReadConstant = (expression: Readonly<Tree.Node>) => StaticValue | null;

function readConstant(source: Source): ReadConstant {
    const isConstant = createConstantClassifier(source);
    return function read(expression) {
        return isConstant(expression) ? ASTUtils.getStaticValue(expression, source.getScope(expression)) : null;
    };
}

function isScalar(value: unknown): boolean {
    return value === null || typeof value !== 'object' && typeof value !== 'function';
}

function equivalentRegex(left: unknown, right: unknown): boolean {
    return left instanceof RegExp && right instanceof RegExp && left.source === right.source &&
        left.flags === right.flags;
}

function compareConstants(left: unknown, right: unknown, kind: OperandKind): boolean {
    if (kind === 'data') {
        return isDeepStrictEqual(left, right);
    }
    if (kind === 'regex') {
        return equivalentRegex(left, right);
    }
    return isScalar(left) && Object.is(left, right);
}

function readArgument(call: AssertionCall, index: number): Expression | null {
    const argument = call.arguments[index];
    return argument === undefined || argument.type === NodeType.SpreadElement ? null : argument;
}

type Check = { readonly call: AssertionCall; readonly origin: BindingOrigin; };
export type CheckPair = { readonly previous: Check; readonly later: Check; };

function sameConstantOperand(constants: ReadConstant, left: Expression, right: Expression, kind: OperandKind): boolean {
    const earlier = constants(left);
    const later = constants(right);
    return earlier !== null && later !== null && compareConstants(earlier.value, later.value, kind);
}

function argumentsMatch(
    constants: ReadConstant,
    analysis: BindingAnalysis,
    pair: CheckPair,
    operands: readonly OperandKind[]
): boolean {
    const { previous, later: { call } } = pair;
    return operands.every(function matches(kind, index) {
        const left = readArgument(previous.call, index);
        const right = readArgument(call, index);
        if (left === null || right === null) {
            return false;
        }
        if (kind === 'value' && analysis.samePreviousOperand(call, index)) {
            return true;
        }
        return sameConstantOperand(constants, left, right, kind);
    });
}

type Message = string | null | undefined;

function annotationMessage(annotation: BindingOrigin['annotation'], constants: ReadConstant): Message {
    if (annotation === null || annotation === 'unknown') {
        return annotation === null ? null : undefined;
    }
    const value = constants(annotation)?.value;
    return typeof value === 'string' ? value : undefined;
}

function isNullish(value: unknown): boolean {
    return value === null || value === undefined;
}

function isMessageKey(key: Readonly<Tree.Property['key']>): boolean {
    return key.type === NodeType.Identifier && key.name === 'message' ||
        key.type === NodeType.Literal && key.value === 'message';
}

function isPlainMessage(
    property: Readonly<Tree.Property | Tree.SpreadElement> | undefined
): property is Readonly<Tree.Property> {
    return property?.type === NodeType.Property && property.kind === 'init' &&
        !property.computed && !property.method && isMessageKey(property.key);
}

function resolveOptionsMessage(value: StaticValue | null, fallback: Message): Message {
    if (value === null) {
        return undefined;
    }
    if (isNullish(value.value)) {
        return fallback;
    }
    return typeof value.value === 'string' ? value.value : undefined;
}

function isNullishConstant(expression: Expression, constants: ReadConstant): boolean {
    const value = constants(expression);
    return value !== null && isNullish(value.value);
}

function readOptionsMessage(options: Expression, constants: ReadConstant, fallback: Message): Message {
    const expression = unwrapExpression(options);
    if (expression.type !== NodeType.ObjectExpression) {
        return isNullishConstant(expression, constants) ? fallback : undefined;
    }
    const [ property ] = expression.properties;
    if (expression.properties.length === 0) {
        return fallback;
    }
    if (expression.properties.length === 1 && isPlainMessage(property)) {
        return resolveOptionsMessage(constants(property.value), fallback);
    }
    return undefined;
}

function readsConstantMessage(call: AssertionCall, constants: ReadConstant): boolean {
    const message = readArgument(call, 0);
    return call.arguments.length === 1 && message !== null && typeof constants(message)?.value === 'string';
}

function isConstantAnnotation(call: AssertionCall, constants: ReadConstant): boolean {
    const { callee } = call;
    return !call.optional && callee.type === NodeType.MemberExpression &&
        readMemberName(callee) === 'annotated' && readsConstantMessage(call, constants);
}

function isStableCallee(callee: Readonly<Tree.CallExpression['callee']>, constants: ReadConstant): boolean {
    function stableMember(member: Readonly<Tree.MemberExpression>): boolean {
        const stableKey = !member.computed || typeof constants(member.property)?.value === 'string';
        return stableKey && isStableCallee(member.object, constants);
    }

    if (callee.type === NodeType.Super) {
        return false;
    }
    const expression = unwrapExpression(callee);
    if (expression.type === NodeType.Identifier) {
        return true;
    }
    if (expression.type === NodeType.MemberExpression) {
        return stableMember(expression);
    }
    return expression.type === NodeType.CallExpression && isConstantAnnotation(expression, constants) &&
        isStableCallee(expression.callee, constants);
}

function effectiveMessage(check: Check, arity: number, constants: ReadConstant): Message {
    const fallback = annotationMessage(check.origin.annotation, constants);
    const options = check.call.arguments[arity];
    if (check.call.arguments.length > arity + 1 || options?.type === NodeType.SpreadElement) {
        return undefined;
    }
    return options === undefined ? fallback : readOptionsMessage(options, constants, fallback);
}

function hasBuilderArity(pair: CheckPair, arity: number): boolean {
    return pair.previous.call.arguments.length === arity && pair.later.call.arguments.length === arity;
}

function checkOperands(method: AssertionMethod, pair: CheckPair): readonly OperandKind[] | undefined {
    if (method.surface === 'require' && !requireChecks.has(method.name)) {
        return undefined;
    }
    const operands = checks.get(method.name);
    if (operands !== undefined && method.surface === 'builder') {
        return hasBuilderArity(pair, operands.length) ? operands : undefined;
    }
    return operands;
}

type CompareChecks = (pair: CheckPair, method: AssertionMethod) => boolean;

export function compareAssertionCalls(source: Source, analysis: BindingAnalysis): CompareChecks {
    const constants = readConstant(source);

    return function equivalent(pair, method) {
        const operands = checkOperands(method, pair);
        if (
            operands === undefined || !isStableCallee(pair.previous.call.callee, constants) ||
            !isStableCallee(pair.later.call.callee, constants)
        ) {
            return false;
        }
        const { previous, later } = pair;
        const message = effectiveMessage(later, operands.length, constants);
        return message !== undefined && message === effectiveMessage(previous, operands.length, constants) &&
            argumentsMatch(constants, analysis, pair, operands);
    };
}
