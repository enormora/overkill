import { AST_NODE_TYPES as NodeType, ASTUtils, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { match } from 'ts-pattern';
import { isAllocationReceiver, type Receiver } from './binding-analysis.ts';
import { handleNode, type NodeHandlers } from './node-handlers.ts';
import { hasUnmodifiedIntrinsics, readMemberName } from './semantic-assertion-operand.ts';

type Node = Readonly<Tree.Node>;
type Call = Readonly<Tree.CallExpression>;
type Source = Readonly<TSESLint.SourceCode>;
type Target = Readonly<Tree.Identifier | Tree.MemberExpression>;
export type Write =
    { readonly kind: 'call'; readonly call: Call; readonly receiver: Node; readonly method: string | null; } |
    { readonly kind: 'target'; readonly target: Target; };

function targets(node: Node | null): readonly Target[] {
    return match(node)
        .with({ type: NodeType.Identifier }, { type: NodeType.MemberExpression }, function (value) {
            return [ value ];
        })
        .with({ type: NodeType.AssignmentPattern }, function ({ left }) {
            return targets(left);
        })
        .with(
            { type: NodeType.ObjectPattern },
            function ({ properties }) {
                return properties.flatMap(function (property) {
                    return targets(property.type === NodeType.RestElement ? property.argument : property.value);
                });
            }
        )
        .with({ type: NodeType.ArrayPattern }, function ({ elements }) {
            return elements.flatMap(targets);
        })
        .with({ type: NodeType.RestElement }, function ({ argument }) {
            return targets(argument);
        })
        .otherwise(function () {
            return [];
        });
}

const staticMutators = new Map([
    [
        'Object',
        new Set([
            'assign',
            'defineProperty',
            'defineProperties',
            'freeze',
            'preventExtensions',
            'seal',
            'setPrototypeOf'
        ])
    ],
    [ 'Reflect', new Set([ 'defineProperty', 'deleteProperty', 'preventExtensions', 'set', 'setPrototypeOf' ]) ]
]);

function isIntrinsic(source: Source, node: Node, name: string): boolean {
    if (node.type !== NodeType.Identifier || node.name !== name) {
        return false;
    }
    const binding = ASTUtils.findVariable(source.getScope(node), node);
    return (binding === null || binding.defs.length === 0) && hasUnmodifiedIntrinsics(source, name);
}

function isStaticMutator(source: Source, object: Node, method: string): boolean {
    return object.type === NodeType.Identifier && staticMutators.get(object.name)?.has(method) === true &&
        isIntrinsic(source, object, object.name);
}

function callWrites(source: Source, call: Call): readonly Write[] {
    if (call.callee.type !== NodeType.MemberExpression) {
        return [];
    }
    const { object } = call.callee;
    const method = readMemberName(call.callee);
    if (method === null) {
        return [];
    }
    const first = call.arguments[0];
    if (isStaticMutator(source, object, method)) {
        return first === undefined || first.type === NodeType.SpreadElement
            ? []
            : [ { kind: 'call', call, receiver: first, method: null } ];
    }
    return [ { kind: 'call', call, receiver: object, method } ];
}

type Assignment = Tree.AssignmentExpression | Tree.ForInStatement | Tree.ForOfStatement;

function targetWrites(node: Node): readonly Write[] {
    return targets(node).map(function (target) {
        return { kind: 'target', target };
    });
}

function assignmentWrites(node: Readonly<Assignment>): readonly Write[] {
    return targetWrites(node.left);
}

const writeReaders: NodeHandlers<Source, readonly Write[]> = {
    [NodeType.CallExpression](node, source) {
        return callWrites(source, node);
    },
    [NodeType.AssignmentExpression]: assignmentWrites,
    [NodeType.ForOfStatement]: assignmentWrites,
    [NodeType.ForInStatement]: assignmentWrites,
    [NodeType.UpdateExpression](node) {
        return targetWrites(node.argument);
    },
    [NodeType.UnaryExpression](node) {
        return node.operator === 'delete' ? targetWrites(node.argument) : [];
    }
};

export function sharedStateWrites(source: Source, node: Node): readonly Write[] {
    return handleNode(writeReaders, node, source) ?? [];
}

export function receiverOf(write: Write): Node | null {
    if (write.kind === 'call') {
        return write.receiver;
    }
    return write.target.type === NodeType.MemberExpression ? write.target.object : null;
}

const arrayMutators = new Set([ 'copyWithin', 'fill', 'pop', 'push', 'reverse', 'shift', 'sort', 'splice', 'unshift' ]);
const collectionMutators = new Map([
    [ 'Map', new Set([ 'clear', 'delete', 'set', 'getOrInsert', 'getOrInsertComputed' ]) ],
    [ 'Set', new Set([ 'add', 'clear', 'delete' ]) ],
    [ 'WeakMap', new Set([ 'delete', 'set', 'getOrInsert', 'getOrInsertComputed' ]) ],
    [ 'WeakSet', new Set([ 'add', 'delete' ]) ]
]);
const dateSetters = /^(?:setTime|setYear|set(?:UTC)?(?:Date|FullYear|Hours|Milliseconds|Minutes|Month|Seconds))$/u;

function constructorMutates(name: string, method: string): boolean {
    if (name === 'Array') {
        return arrayMutators.has(method);
    }
    return name === 'Date' ? dateSetters.test(method) : collectionMutators.get(name)?.has(method) === true;
}

function mutatesConstructedReceiver(source: Source, method: string, receiver: Exclude<Receiver, Tree.Node>): boolean {
    if (receiver.root.kind !== 'construction' || receiver.path.length > 0) {
        return false;
    }
    const { callee } = receiver.root.node;
    return callee.type === NodeType.Identifier && isIntrinsic(source, callee, callee.name) &&
        constructorMutates(callee.name, method);
}

export function mutatesReceiver(source: Source, method: string | null, receiver: Receiver): boolean {
    if (method === null) {
        return true;
    }
    if (isAllocationReceiver(receiver)) {
        return receiver.type === NodeType.ArrayExpression && arrayMutators.has(method) &&
            hasUnmodifiedIntrinsics(source, 'Array');
    }
    return mutatesConstructedReceiver(source, method, receiver);
}
