import { AST_NODE_TYPES as NodeType, type TSESLint, type TSESTree as Tree } from '@typescript-eslint/utils';
import { isFinalizer } from './binding-frames.ts';
import { collectReachableSegments, type ReadSuccessors } from './reachable-segments.ts';
import type { Frame } from './reaching-bindings.ts';

type Node = Readonly<Tree.Node>;
type Segment = TSESLint.CodePathSegment;

const pathKinds = [ 'normal', 'abrupt' ] as const;

function skipNormalPaths(segments: readonly Segment[]): readonly Segment[] {
    return segments.slice(Math.ceil(segments.length / pathKinds.length));
}

function abruptFinalizerSegments(boundaries: Frame['blockEntries']): ReadonlyMap<Segment, Node> {
    return new Map(
        Array.from(boundaries).flatMap(function readAbruptSegments([ block, segments ]) {
            const abrupt = isFinalizer(block) ? skipNormalPaths(segments) : [];
            return abrupt.map(function belongToBlock(segment) {
                return [ segment, block ] as const;
            });
        })
    );
}

function handlerProtecting(block: Node): Node | null {
    const { parent } = block;
    return parent?.type === NodeType.TryStatement && parent.block === block ? parent.handler : null;
}

function enclosingHandler(frame: Frame, node: Node): Node | null {
    for (let child: Node | undefined = node; child !== undefined && child !== frame.node; child = child.parent) {
        const handler = handlerProtecting(child);
        if (handler !== null) {
            return handler;
        }
    }
    return null;
}

function returns(frame: Frame, segment: Segment): boolean {
    return frame.events.get(segment)?.some(function isReturn({ node }) {
        return node.type === NodeType.ReturnStatement;
    }) === true;
}

export function completingSuccessors(frame: Frame, avoided: ReadonlySet<Segment>): ReadSuccessors {
    const abruptEntries = abruptFinalizerSegments(frame.blockEntries);
    const abruptExits = abruptFinalizerSegments(frame.blockExits);

    function readOpenSuccessors(segment: Segment): readonly Segment[] {
        return segment.nextSegments.filter(function isOpen(successor) {
            return !avoided.has(successor);
        });
    }

    function recoveriesFromError(entry: Segment, finalizer: Node): readonly Segment[] {
        const handler = enclosingHandler(frame, finalizer);
        const handlerEntries = handler === null ? [] : frame.blockEntries.get(handler) ?? [];

        function recovers(segment: Segment): boolean {
            return handlerEntries.includes(segment) || returns(frame, segment);
        }

        const reached = collectReachableSegments([ entry ], function readUntilRecovery(segment) {
            return recovers(segment) ? [] : readOpenSuccessors(segment);
        });
        return Array.from(reached).filter(recovers);
    }

    return function readCompletingSuccessors(segment) {
        const leavesDeliberately = abruptExits.has(segment) || returns(frame, segment);
        return readOpenSuccessors(segment).flatMap(function resolveError(successor) {
            const finalizer = abruptEntries.get(successor);
            return finalizer === undefined || leavesDeliberately
                ? [ successor ]
                : recoveriesFromError(successor, finalizer);
        });
    };
}
