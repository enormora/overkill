import { AST_NODE_TYPES as NodeType, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import type { BindingAnalysis } from './binding-analysis.ts';
import type { FunctionNode } from './binding-origin.ts';
import { countProvenElements } from './guaranteed-iteration.ts';
import { readMemberName } from './semantic-assertion-operand.ts';

type Node = Readonly<Tree.Node>;
type Call = Readonly<Tree.CallExpression>;
type SourceCode = Readonly<TSESLint.SourceCode>;
type FunctionUse = { readonly call: Call; readonly mayNeverRun: boolean; };

const iterationMethods: ReadonlySet<string> = new Set([
    'every',
    'filter',
    'find',
    'findIndex',
    'findLast',
    'findLastIndex',
    'flatMap',
    'forEach',
    'map',
    'reduce',
    'reduceRight',
    'some'
]);

const reducers: ReadonlySet<string> = new Set([ 'reduce', 'reduceRight' ]);
const elementsForFirstReduction = 2;

function elementsUntilFirstInvocation(method: string, call: Call): number {
    const startsWithElement = reducers.has(method) && call.arguments.length === 1;
    return startsWithElement ? elementsForFirstReduction : 1;
}

function isRejectionHandler(method: string | null, index: number): boolean {
    return method === 'catch' && index === 0 || method === 'then' && index === 1;
}

function mayNeverInvoke(source: SourceCode, call: Call, index: number): boolean {
    if (call.callee.type !== NodeType.MemberExpression) {
        return false;
    }
    const method = readMemberName(call.callee);
    if (method === null || index !== 0 || !iterationMethods.has(method)) {
        return isRejectionHandler(method, index);
    }
    return countProvenElements(source, call.callee.object) < elementsUntilFirstInvocation(method, call);
}

const expressionWrappers: ReadonlySet<NodeType> = new Set([
    NodeType.TSAsExpression,
    NodeType.TSNonNullExpression,
    NodeType.TSSatisfiesExpression,
    NodeType.TSTypeAssertion
]);

function outermostExpression(node: Node): Node {
    let expression = node;
    while (expression.parent !== undefined && expressionWrappers.has(expression.parent.type)) {
        expression = expression.parent;
    }
    return expression;
}

export function isStoredLocally(node: FunctionNode): boolean {
    const { parent } = outermostExpression(node);
    return node.type === NodeType.FunctionDeclaration || parent?.type === NodeType.VariableDeclarator ||
        parent?.type === NodeType.AssignmentExpression;
}

export function callbackMayNeverRun(source: SourceCode, callback: FunctionNode): boolean {
    const argument = outermostExpression(callback);
    const { parent } = argument;
    return parent?.type === NodeType.CallExpression && parent.callee !== argument &&
        mayNeverInvoke(
            source,
            parent,
            parent.arguments.findIndex(function isCallback(candidate) {
                return candidate === argument;
            })
        );
}

export function indexFunctionUses(
    source: SourceCode,
    analysis: BindingAnalysis,
    calls: readonly Call[]
): ReadonlyMap<FunctionNode, readonly FunctionUse[]> {
    const uses = new Map<FunctionNode, FunctionUse[]>();

    function addUse(value: Node, use: FunctionUse): void {
        const origin = analysis.originOf(value);
        if (origin?.root.kind === 'function' && origin.path.length === 0) {
            const previous = uses.get(origin.root.node) ?? [];
            uses.set(origin.root.node, [ ...previous, use ]);
        }
    }

    for (const call of calls) {
        addUse(call.callee, { call, mayNeverRun: false });
        for (const [ index, argument ] of call.arguments.entries()) {
            addUse(argument, { call, mayNeverRun: mayNeverInvoke(source, call, index) });
        }
    }
    return uses;
}
