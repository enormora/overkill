import type { TypeNode, CallExpression, Expression, Block } from 'typescript-beta/ast';
import type { Relation } from './relation-evidence.ts';
import { UnsupportedEvidenceError } from './unsupported-evidence-error.ts';
import type { AnalyzedSymbol, SourceAnalysis } from './source-analysis-port.ts';
import { sourceSymbol } from './source-analysis.ts';
import type { CallRejection } from './assertion-reference.ts';

type CallRelation = 'acceptsCall' | 'rejectsCall';

type NativeRelationReference = {
    readonly kind: 'relation';
    readonly relation: Relation;
    readonly negated: boolean;
    readonly actual: TypeNode;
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
    readonly actual: TypeNode;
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
const typeMembers = new Set([ ...comparisons.keys(), 'hasKey', 'lacksKey', 'acceptsCall', 'rejectsCall', 'table' ]);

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

type ReferenceSyntax = {
    readonly expression: Expression;
    readonly types: readonly TypeNode[];
    readonly operands: readonly Expression[];
    readonly called: boolean;
};
function referenceSyntax(analysis: SourceAnalysis, node: Expression): ReferenceSyntax {
    return analysis.compiler.isCallExpression(node)
        ? {
            expression: node.expression,
            types: Array.from(node.typeArguments ?? []),
            operands: node.arguments,
            called: true
        }
        : { expression: node, types: [], operands: [], called: false };
}
type TypeOperands = readonly [actual: TypeNode, expected: TypeNode];

function typeOperands(syntax: ReferenceSyntax, operands: readonly Expression[]): TypeOperands {
    const [ actual, expected, ...extra ] = syntax.types;
    if (
        actual === undefined || expected === undefined || extra.length > 0 ||
        syntax.operands.length > 0 || operands.length > 0
    ) {
        throw new UnsupportedEvidenceError(
            'Type comparisons require two type arguments and no runtime operands.',
            undefined
        );
    }
    return [ actual, expected ];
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

function callReason(
    compiler: SourceAnalysis['compiler'],
    relation: CallRelation,
    syntax: ReferenceSyntax
): CallRejection | null {
    const [ reason ] = syntax.operands;
    if (relation === 'acceptsCall') {
        return null;
    }
    if (reason === undefined || syntax.operands.length !== 1 || !compiler.isStringLiteral(reason)) {
        throw new UnsupportedEvidenceError('Call rejection requires one literal reason.', undefined);
    }
    return rejectionReason(reason.text);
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

function callProbe(
    analysis: SourceAnalysis,
    relation: CallRelation,
    syntax: ReferenceSyntax,
    operands: readonly Expression[]
): CallProbe {
    if (syntax.types.length > 0 || syntax.called !== (relation === 'rejectsCall')) {
        throw new UnsupportedEvidenceError('Invalid native call assertion reference.', undefined);
    }
    return {
        kind: 'call',
        relation,
        negated: false,
        reason: callReason(analysis.compiler, relation, syntax),
        probe: probeExpression(analysis.compiler, operands)
    };
}

function modernReference(
    analysis: SourceAnalysis,
    member: string,
    syntax: ReferenceSyntax,
    operands: readonly Expression[]
): NativeReference {
    if (member === 'acceptsCall' || member === 'rejectsCall') {
        return callProbe(analysis, member, syntax, operands);
    }
    const relation = comparisons.get(member);
    if (relation === undefined) {
        throw new UnsupportedEvidenceError('Unknown comparison on types.', undefined);
    }
    const [ actual, expected ] = typeOperands(syntax, operands);
    return {
        kind: 'relation',
        relation,
        negated: member === 'notEqual' || member === 'notAssignableTo',
        actual,
        expected
    };
}

function keyComparison(
    member: KeyReference['relation'],
    expression: CallExpression,
    syntax: ReferenceSyntax,
    operands: readonly Expression[]
): KeyReference {
    const [ actual, key ] = typeOperands(syntax, operands);
    return { kind: 'key', relation: member, negated: false, actual, key, expression };
}

export async function nativeReference(
    analysis: SourceAnalysis,
    node: Expression,
    operands: readonly Expression[] = []
): Promise<NativeReference> {
    const syntax = referenceSyntax(analysis, node);
    const member = await typesMember(analysis, syntax.expression);
    if (member === null) {
        throw new UnsupportedEvidenceError('Assertion reference is not an export of the type-test package.', undefined);
    }
    if ((member === 'hasKey' || member === 'lacksKey') && analysis.compiler.isCallExpression(node)) {
        return keyComparison(member, node, syntax, operands);
    }
    return modernReference(analysis, member, syntax, operands);
}
