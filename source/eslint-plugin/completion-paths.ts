import type { TSESLint, TSESTree as Tree } from '@typescript-eslint/utils';
import { loopWithBody } from './binding-frames.ts';
import { completingSuccessors } from './completing-successors.ts';
import { collectReachableSegments } from './reachable-segments.ts';
import type { Frame, LoopStatement } from './reaching-bindings.ts';

type Node = Readonly<Tree.Node>;
type Segment = TSESLint.CodePathSegment;
type GuaranteedLoop = { readonly arrival: Node; readonly entry: readonly Segment[]; };

export type FindGuaranteedArrival = (loop: LoopStatement) => Node | null;

function segmentsEvaluating(frame: Frame, node: Node): ReadonlySet<Segment> {
    const segments = new Set<Segment>();
    for (const [ segment, events ] of frame.events) {
        const evaluatesNode = events.some(function isEvaluation(event) {
            return event.kind === 'expression' && event.node === node;
        });
        if (evaluatesNode) {
            segments.add(segment);
        }
    }
    return segments;
}

function completesAvoiding(frame: Frame, starts: readonly Segment[], avoided: ReadonlySet<Segment>): boolean {
    const remaining = starts.filter(function isOpen(segment) {
        return segment.reachable && !avoided.has(segment);
    });
    const reachable = collectReachableSegments(remaining, completingSuccessors(frame, avoided));
    return frame.path.returnedSegments.some(function isReached(segment) {
        return reachable.has(segment);
    });
}

function readGuaranteedLoop(frame: Frame, body: Node, findArrival: FindGuaranteedArrival): GuaranteedLoop | null {
    const loop = loopWithBody(body);
    if (loop === undefined) {
        return null;
    }
    const arrival = findArrival(loop);
    const entry = frame.blockEntries.get(body);
    return arrival === null || entry === undefined ? null : { arrival, entry };
}

function enclosingGuaranteedLoop(frame: Frame, node: Node, findArrival: FindGuaranteedArrival): GuaranteedLoop | null {
    for (let child: Node | undefined = node; child !== undefined && child !== frame.node; child = child.parent) {
        const loop = readGuaranteedLoop(frame, child, findArrival);
        if (loop !== null) {
            return loop;
        }
    }
    return null;
}

export function canCompleteWithout(frame: Frame, node: Node, findArrival: FindGuaranteedArrival): boolean {
    const evaluating = segmentsEvaluating(frame, node);
    if (evaluating.size === 0) {
        return false;
    }
    const loop = enclosingGuaranteedLoop(frame, node, findArrival);
    if (loop === null) {
        return completesAvoiding(frame, [ frame.path.initialSegment ], evaluating);
    }
    return completesAvoiding(frame, loop.entry, evaluating) || canCompleteWithout(frame, loop.arrival, findArrival);
}
