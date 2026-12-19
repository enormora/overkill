import { AST_NODE_TYPES as NodeType, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { match } from 'ts-pattern';
import type { Frame } from './reaching-bindings.ts';

type Node = Readonly<Tree.Node>;
type Segment = TSESLint.CodePathSegment;
type SegmentOperations = ReadonlyMap<Segment, readonly Node[]>;

const directOperations: ReadonlySet<NodeType> = new Set([
    NodeType.AwaitExpression,
    NodeType.CallExpression,
    NodeType.NewExpression,
    NodeType.TaggedTemplateExpression,
    NodeType.ThrowStatement
]);

function isOperation(node: Node): boolean {
    return match(node)
        .with({ type: NodeType.AssignmentExpression }, function ({ left }) {
            return left.type === NodeType.MemberExpression;
        })
        .with({ type: NodeType.UpdateExpression }, function ({ argument }) {
            return argument.type === NodeType.MemberExpression;
        })
        .with(
            { type: NodeType.UnaryExpression, operator: 'delete' },
            function ({ argument }) {
                return argument.type === NodeType.MemberExpression;
            }
        )
        .otherwise(function ({ type }) {
            return directOperations.has(type);
        });
}

function isComposedOperation(node: Node, boundary: Node): boolean {
    for (let child = node; child.parent !== undefined && child.parent !== boundary; child = child.parent) {
        const { parent } = child;
        if (parent.type === NodeType.SequenceExpression && !Object.is(parent.expressions.at(-1), child)) {
            return false;
        }
        if (isOperation(parent)) {
            return true;
        }
    }
    return false;
}

function readOperations(frame: Frame, segment: Segment): readonly Node[] {
    return (frame.events.get(segment) ?? []).flatMap(function readOperation(event) {
        const { node } = event;
        return event.kind === 'expression' && isOperation(node) && !isComposedOperation(node, frame.node)
            ? [ node ]
            : [];
    });
}

function collectReachableSegments(initial: Segment): ReadonlySet<Segment> {
    const reachable = new Set([ initial ]);
    const pending = [ initial ];
    while (pending.length > 0) {
        pending.pop()?.nextSegments.forEach(function queueSuccessor(successor) {
            if (successor.reachable && !reachable.has(successor)) {
                reachable.add(successor);
                pending.push(successor);
            }
        });
    }
    return reachable;
}

function readSuccessorOperations(segment: Segment, operations: SegmentOperations): readonly Node[] {
    return segment.nextSegments.flatMap(function readSuccessor(successor) {
        return operations.get(successor) ?? [];
    });
}

const distinctOperationCount = 2;

function reachingOperations(segments: SegmentOperations): SegmentOperations {
    const reaching = new Map<Segment, readonly Node[]>();
    const pending = new Set(segments.keys());

    function settle(segment: Segment): void {
        pending.delete(segment);
        const here = segments.get(segment) ?? [];
        const following = readSuccessorOperations(segment, reaching);
        const distinct = Array.from(new Set([ ...here, ...following ])).slice(0, distinctOperationCount);
        if (distinct.length > (reaching.get(segment)?.length ?? 0)) {
            reaching.set(segment, distinct);
            segment
                .prevSegments
                .filter(function (predecessor) {
                    return segments.has(predecessor);
                })
                .forEach(
                    function queue(predecessor) {
                        pending.add(predecessor);
                    }
                );
        }
    }

    while (pending.size > 0) {
        const segment = pending.values().next().value;
        if (segment !== undefined) {
            settle(segment);
        }
    }
    return reaching;
}

function earlierSetup(left: Node | null, right: Node): Node {
    return left === null || right.range[0] < left.range[0] ? right : left;
}

function findSetupBefore(operations: readonly Node[], following: readonly Node[]): Node | null {
    const later = new Set(following);
    let earliest: Node | null = null;
    for (const operation of operations.toReversed()) {
        if (later.size >= distinctOperationCount || later.size === 1 && !later.has(operation)) {
            earliest = earlierSetup(earliest, operation);
        }
        later.add(operation);
    }
    return earliest;
}

export function findSetupOperation(frame: Frame): Node | null {
    const segments = collectReachableSegments(frame.path.initialSegment);
    const operations = new Map(Array.from(segments, function readSegment(segment) {
        return [ segment, readOperations(frame, segment) ] as const;
    }));
    const reaching = reachingOperations(operations);
    let earliest: Node | null = null;
    for (const [ segment, statements ] of operations) {
        const setup = findSetupBefore(statements, readSuccessorOperations(segment, reaching));
        if (setup !== null) {
            earliest = earlierSetup(earliest, setup);
        }
    }
    return earliest;
}
