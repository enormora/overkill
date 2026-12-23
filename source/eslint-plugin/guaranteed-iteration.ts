import { AST_NODE_TYPES as NodeType, ASTUtils, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { match } from 'ts-pattern';
import type { LoopStatement } from './reaching-bindings.ts';
import { readLocalOperand, readMemberName } from './semantic-assertion-operand.ts';

type Node = Readonly<Tree.Node>;
type SourceCode = Readonly<TSESLint.SourceCode>;
type Counter = { readonly name: string; readonly start: Readonly<Tree.Expression>; };
type Bound = { readonly operator: string; readonly limit: Node; };

function readEntriesReceiver(value: Readonly<Tree.Expression>): Readonly<Tree.Expression> | null {
    if (value.type !== NodeType.CallExpression || value.callee.type !== NodeType.MemberExpression) {
        return null;
    }
    return readMemberName(value.callee) === 'entries' ? value.callee.object : null;
}

export function countProvenElements(source: SourceCode, collection: Readonly<Tree.Expression>): number {
    const value = readLocalOperand(source, collection);
    const receiver = readEntriesReceiver(value);
    const elements = receiver === null ? value : readLocalOperand(source, receiver);
    if (elements.type !== NodeType.ArrayExpression) {
        return 0;
    }
    return elements
        .elements
        .filter(function isElement(element) {
            return element !== null && element.type !== NodeType.SpreadElement;
        })
        .length;
}

function readCounter(init: Node | null): Counter | null {
    const declaration = init?.type === NodeType.VariableDeclaration ? init.declarations[0] : undefined;
    if (declaration?.id.type !== NodeType.Identifier || declaration.init === null) {
        return null;
    }
    return { name: declaration.id.name, start: declaration.init };
}

function readBound(loop: Readonly<Tree.ForStatement>, counter: Counter): Bound | null {
    const { test } = loop;
    if (test?.type !== NodeType.BinaryExpression) {
        return null;
    }
    const { left, operator, right } = test;
    return left.type === NodeType.Identifier && left.name === counter.name ? { operator, limit: right } : null;
}

function readNumber(source: SourceCode, expression: Node): number | null {
    const constant = ASTUtils.getStaticValue(expression, source.getScope(expression));
    return typeof constant?.value === 'number' ? constant.value : null;
}

function startsWithinBound(operator: string, start: number, bound: number): boolean {
    return match(operator)
        .with('<', function () {
            return start < bound;
        })
        .with('<=', function () {
            return start <= bound;
        })
        .with('>', function () {
            return start > bound;
        })
        .with('>=', function () {
            return start >= bound;
        })
        .otherwise(function () {
            return false;
        });
}

function countsAtLeastOnce(source: SourceCode, loop: Readonly<Tree.ForStatement>): boolean {
    const counter = readCounter(loop.init);
    const bound = counter === null ? null : readBound(loop, counter);
    if (counter === null || bound === null) {
        return false;
    }
    const start = readNumber(source, counter.start);
    const limit = readNumber(source, bound.limit);
    return start !== null && limit !== null && startsWithinBound(bound.operator, start, limit);
}

export function findGuaranteedArrival(source: SourceCode, loop: LoopStatement): Node | null {
    return match(loop)
        .with({ type: NodeType.ForOfStatement }, function ({ right }) {
            return countProvenElements(source, right) > 0 ? right : null;
        })
        .with({ type: NodeType.ForStatement }, function (counted) {
            return countsAtLeastOnce(source, counted) ? counted.init : null;
        })
        .otherwise(function () {
            return null;
        });
}
