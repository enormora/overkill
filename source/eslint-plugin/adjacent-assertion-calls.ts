import { match } from 'ts-pattern';
import { AST_NODE_TYPES as NodeType, type TSESTree as Tree } from '@typescript-eslint/utils';
import type { AssertionCall } from './assertion-pair-observations.ts';
import type { BindingAnalysis } from './binding-analysis.ts';
import { type BindingOrigin, type FunctionNode, isFunction } from './binding-origin.ts';
import type { AssertionMethod } from './assertion-methods.ts';
import { unwrapExpression } from './semantic-assertion-operand.ts';

type Node = Readonly<Tree.Node>;
type Expression = Readonly<Tree.Expression>;
type PairKind = 'body' | 'group';
type Pair = { readonly kind: PairKind; readonly previous: AssertionCall; };

function directCall(expression: Expression | null): AssertionCall | null {
    if (expression === null) {
        return null;
    }
    const value = unwrapExpression(expression);
    return value.type === NodeType.CallExpression && !value.optional ? value : null;
}

function declarationCall(declaration: Readonly<Tree.VariableDeclarator>): AssertionCall | null {
    return declaration.id.type === NodeType.Identifier ? directCall(declaration.init) : null;
}

function statementCall(statement: Readonly<Tree.Statement>): AssertionCall | null {
    if (statement.type === NodeType.ExpressionStatement) {
        return directCall(statement.expression);
    }
    const declaration = statement.type === NodeType.VariableDeclaration && statement.declarations.length === 1
        ? statement.declarations[0]
        : undefined;
    return declaration === undefined ? null : declarationCall(declaration);
}

export function assertionBody(call: AssertionCall): FunctionNode | null {
    let node: Node | undefined = call.parent;
    while (node !== undefined) {
        if (isFunction(node)) {
            return node;
        }
        node = node.parent;
    }
    return null;
}

function isGroup(call: AssertionCall, origin: BindingOrigin, method: AssertionMethod | null): boolean {
    return method?.surface === 'builder' && method.name === 'group' &&
        origin.root.kind === 'parameter' && origin.root.owner === assertionBody(call);
}

type ResolveMethod = (origin: BindingOrigin) => AssertionMethod | null;
export type AdjacentCalls = {
    readonly calls: readonly AssertionCall[];
    readonly pairs: ReadonlyMap<AssertionCall, Pair>;
    readonly visit: (node: Node) => void;
    readonly groupedCalls: (analysis: BindingAnalysis, resolveMethod: ResolveMethod) => ReadonlySet<AssertionCall>;
    readonly previousCall: (call: AssertionCall) => AssertionCall | undefined;
};

function groupChildren(
    analysis: BindingAnalysis,
    resolveMethod: ResolveMethod,
    call: AssertionCall
): readonly (AssertionCall | null)[] {
    const origin = analysis.originOf(call.callee);
    return origin !== null && isGroup(call, origin, resolveMethod(origin)) ? analysis.groupChildren(call) : [];
}

export function collectAdjacentAssertionCalls(): AdjacentCalls {
    const calls: AssertionCall[] = [];
    const pairs = new Map<AssertionCall, Pair>();

    function addPair(previous: AssertionCall | null, call: AssertionCall | null, kind: PairKind): void {
        if (previous !== null && call !== null) {
            pairs.set(call, { previous, kind });
        }
    }

    function addSequence(sequence: readonly (AssertionCall | null)[], kind: PairKind): void {
        let previous: AssertionCall | null = null;
        for (const call of sequence) {
            addPair(previous, call, kind);
            previous = call;
        }
    }

    function addStatements(statements: readonly Readonly<Tree.Statement>[]): void {
        let previous: Readonly<Tree.Statement> | null = null;
        for (const statement of statements) {
            if (previous !== null) {
                const bothAreStandaloneChecks = previous.type === NodeType.ExpressionStatement &&
                    statement.type === NodeType.ExpressionStatement;
                const kind = bothAreStandaloneChecks ? 'body' : 'group';
                addPair(statementCall(previous), statementCall(statement), kind);
            }
            previous = statement;
        }
    }

    function visit(node: Node): void {
        match(node)
            .with({ type: NodeType.CallExpression }, function collect(call) {
                calls.push(call);
            })
            .with({ type: NodeType.BlockStatement }, function collect(block) {
                addStatements(block.body);
            })
            .with({ type: NodeType.SwitchCase }, function collect(branch) {
                addStatements(branch.consequent);
            })
            .with({ type: NodeType.SequenceExpression }, function collect(sequence) {
                addSequence(sequence.expressions.map(directCall), 'body');
            })
            .with({ type: NodeType.ArrayExpression }, function collect(array) {
                addSequence(
                    array.elements.map(function readElement(element) {
                        return element?.type === NodeType.SpreadElement ? null : directCall(element);
                    }),
                    'group'
                );
            })
            .with({ type: NodeType.VariableDeclaration }, function collect(declaration) {
                addSequence(declaration.declarations.map(declarationCall), 'group');
            })
            .otherwise(function ignore() {
                return undefined;
            });
    }

    function groupedCalls(analysis: BindingAnalysis, resolveMethod: ResolveMethod): ReadonlySet<AssertionCall> {
        const grouped = new Set<AssertionCall>();

        function addGroup(children: readonly (AssertionCall | null)[]): void {
            let previous: AssertionCall | null = null;
            for (const child of children) {
                if (child !== null && previous !== null && pairs.get(child)?.previous === previous) {
                    grouped.add(child);
                }
                previous = child;
            }
        }

        for (const call of calls) {
            addGroup(groupChildren(analysis, resolveMethod, call));
        }
        return grouped;
    }

    return {
        calls,
        pairs,
        visit,
        groupedCalls,
        previousCall(call: AssertionCall) {
            return pairs.get(call)?.previous;
        }
    };
}
