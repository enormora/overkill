import type { TypeNode, CallExpression, Expression, Block, PropertyAccessExpression } from 'typescript-compiler/ast';
import type { Relation } from './relation-evidence.ts';
import { UnsupportedEvidenceError } from './unsupported-evidence-error.ts';
import type { AnalyzedSymbol, SourceAnalysis } from './source-analysis-port.ts';
import { sourceSymbol } from './source-analysis.ts';
import type { CallRejection } from './assertion-reference.ts';

export type ActualOperand =
    { readonly kind: 'expression'; readonly node: Expression; } |
    { readonly kind: 'type'; readonly node: TypeNode; };

type CallRelation = 'acceptsCall' | 'rejectsCall';

type NativeRelationReference = {
    readonly kind: 'relation';
    readonly relation: Relation;
    readonly negated: boolean;
    readonly actual: ActualOperand;
    readonly expected: TypeNode;
};
export type CallProbe = {
    readonly kind: 'call';
    readonly relation: CallRelation;
    readonly negated: false;
    readonly reason: CallRejection | null;
    readonly probe: CallExpression;
};
export type KeyReference = {
    readonly kind: 'key';
    readonly relation: 'hasKey' | 'lacksKey';
    readonly negated: false;
    readonly actual: ActualOperand;
    readonly key: TypeNode;
    readonly expression: CallExpression;
};
export type NativeReference = CallProbe | KeyReference | NativeRelationReference;

const comparisons: ReadonlyMap<string, Relation> = new Map([
    [ 'equal', 'equal' ],
    [ 'notEqual', 'equal' ],
    [ 'assignableTo', 'assignableTo' ],
    [ 'notAssignableTo', 'assignableTo' ]
]);
const typeMembers = new Set([ 'of', 'ofCall', 'table' ]);

async function expressionSymbol(
    analysis: SourceAnalysis,
    expression: Expression
): Promise<AnalyzedSymbol | undefined> {
    const node = analysis.compiler.isPropertyAccessExpression(expression) ? expression.name : expression;
    return await sourceSymbol(analysis, node);
}

export async function typesMember(
    analysis: SourceAnalysis,
    expression: Expression
): Promise<string | null> {
    if (!analysis.compiler.isPropertyAccessExpression(expression) || !typeMembers.has(expression.name.text)) {
        return null;
    }
    const symbol = await expressionSymbol(analysis, expression.expression);
    const exports = await analysis.getRelationModuleExports();
    return symbol?.name === 'types' && exports.includes(symbol) ? expression.name.text : null;
}

function rejectionReason(value: string): CallRejection {
    const reasons: readonly CallRejection[] = [ 'argument-count', 'argument-type', 'no-matching-overload' ];
    const match = reasons.find(function matches(reason) {
        return reason === value;
    });
    if (match !== undefined) {
        return match;
    }
    throw new UnsupportedEvidenceError('Unknown call rejection reason.', undefined);
}

function blockProbe(
    compiler: SourceAnalysis['compiler'],
    body: Block
): Expression | undefined {
    const [ statement ] = body.statements;
    if (statement === undefined || body.statements.length !== 1) {
        return undefined;
    }
    if (compiler.isExpressionStatement(statement) || compiler.isReturnStatement(statement)) {
        return statement.expression;
    }
    return undefined;
}

function callbackProbe(
    compiler: SourceAnalysis['compiler'],
    callback: Expression
): Expression | undefined {
    if (
        !compiler.isArrowFunction(callback) && !compiler.isFunctionExpression(callback) ||
        callback.parameters.length > 0 || callback.asteriskToken !== undefined
    ) {
        return undefined;
    }
    const { body } = callback;
    return compiler.isBlock(body) ? blockProbe(compiler, body) : body;
}

function probeExpression(
    compiler: SourceAnalysis['compiler'],
    operands: readonly Expression[]
): CallExpression {
    const [ callback ] = operands;
    if (callback !== undefined && operands.length === 1) {
        const call = callbackProbe(compiler, callback);
        if (call !== undefined && compiler.isCallExpression(call)) {
            return call;
        }
    }
    throw new UnsupportedEvidenceError('A call assertion requires an inline function containing one call.', undefined);
}

function singleOperand<Operand>(operands: readonly Operand[]): Operand | undefined {
    return operands.length === 1 ? operands[0] : undefined;
}

function callRejection(
    analysis: SourceAnalysis,
    member: string,
    operands: readonly Expression[]
): CallRejection | null {
    if (member === 'isAccepted' && operands.length === 0) {
        return null;
    }
    const reason = singleOperand(operands);
    if (
        member === 'isRejected' && reason !== undefined &&
        analysis.compiler.isStringLiteral(reason)
    ) {
        return rejectionReason(reason.text);
    }
    throw new UnsupportedEvidenceError(
        'Use isAccepted() or isRejected() with one literal rejection reason.',
        undefined
    );
}

function callProbe(
    analysis: SourceAnalysis,
    subject: CallExpression,
    assertion: CallExpression,
    member: string
): CallProbe {
    if (subject.typeArguments !== undefined || assertion.typeArguments !== undefined) {
        throw new UnsupportedEvidenceError('Call assertions do not take type arguments.', undefined);
    }
    const reason = callRejection(analysis, member, assertion.arguments);
    return {
        kind: 'call',
        relation: reason === null ? 'acceptsCall' : 'rejectsCall',
        negated: false,
        reason,
        probe: probeExpression(analysis.compiler, subject.arguments)
    };
}

function expressionOperand(analysis: SourceAnalysis, subject: CallExpression): Expression | undefined {
    if (subject.typeArguments !== undefined) {
        return undefined;
    }
    const expression = singleOperand(subject.arguments);
    return expression === undefined || analysis.compiler.isSpreadElement(expression) ? undefined : expression;
}

function actualOperand(analysis: SourceAnalysis, subject: CallExpression): ActualOperand {
    const expression = expressionOperand(analysis, subject);
    if (expression !== undefined) {
        return { kind: 'expression', node: expression };
    }
    const type = singleOperand(subject.typeArguments ?? []);
    if (type !== undefined && subject.arguments.length === 0) {
        return { kind: 'type', node: type };
    }
    throw new UnsupportedEvidenceError('types.of requires one type argument or one expression.', undefined);
}

function expectedOperand(assertion: CallExpression): TypeNode {
    const expected = singleOperand(assertion.typeArguments ?? []);
    if (expected === undefined || assertion.arguments.length > 0) {
        throw new UnsupportedEvidenceError(
            'Type comparisons require one expected type and no value arguments.',
            undefined
        );
    }
    return expected;
}

function comparison(
    analysis: SourceAnalysis,
    subject: CallExpression,
    assertion: CallExpression,
    member: string
): NativeReference {
    const expected = expectedOperand(assertion);
    const actual = actualOperand(analysis, subject);
    if (member === 'hasKey' || member === 'lacksKey') {
        return { kind: 'key', relation: member, negated: false, actual, key: expected, expression: assertion };
    }
    const relation = comparisons.get(member);
    if (relation === undefined) {
        throw new UnsupportedEvidenceError('Unknown type comparison.', undefined);
    }
    return {
        kind: 'relation',
        relation,
        negated: member === 'notEqual' || member === 'notAssignableTo',
        actual,
        expected
    };
}

function isOptionalReference(
    assertion: CallExpression,
    member: PropertyAccessExpression,
    subject: CallExpression
): boolean {
    return assertion.questionDotToken !== undefined || member.questionDotToken !== undefined ||
        subject.questionDotToken !== undefined;
}

type AssertionSyntax = {
    readonly assertion: CallExpression;
    readonly subject: CallExpression;
    readonly terminal: string;
};

function assertionSyntax(analysis: SourceAnalysis, node: Expression): AssertionSyntax {
    const { compiler } = analysis;
    if (compiler.isCallExpression(node) && compiler.isPropertyAccessExpression(node.expression)) {
        const subject = node.expression.expression;
        if (compiler.isCallExpression(subject) && !isOptionalReference(node, node.expression, subject)) {
            return { assertion: node, subject, terminal: node.expression.name.text };
        }
    }
    throw new UnsupportedEvidenceError('Assertion reference is not an export of the type-test package.', undefined);
}

export async function nativeReference(analysis: SourceAnalysis, node: Expression): Promise<NativeReference> {
    const { assertion, subject, terminal } = assertionSyntax(analysis, node);
    const author = await typesMember(analysis, subject.expression);
    if (author === 'ofCall') {
        return callProbe(analysis, subject, assertion, terminal);
    }
    if (author === 'of') {
        return comparison(analysis, subject, assertion, terminal);
    }
    throw new UnsupportedEvidenceError('Assertion reference is not an export of the type-test package.', undefined);
}
